-- Shuffle option order per mock exam session (and re-shuffle on every replay or new exam)
-- while preserving each exam's exact option order across draft, submission, and repeated history views.
-- Practice, wrong book, favorites, and library queries continue reading question_options in bank order.

CREATE OR REPLACE FUNCTION shuffle_option_order(
  original_ids uuid[],
  avoid_first uuid[] DEFAULT NULL,
  avoid_second uuid[] DEFAULT NULL
) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  total integer := COALESCE(cardinality(original_ids), 0);
  candidate uuid[];
  attempts integer := 0;
BEGIN
  IF total <= 1 THEN
    RETURN original_ids;
  END IF;

  IF total = 2 THEN
    IF avoid_first IS NOT NULL AND original_ids = avoid_first THEN
      RETURN ARRAY[original_ids[2], original_ids[1]];
    END IF;
    IF avoid_second IS NOT NULL AND original_ids = avoid_second THEN
      RETURN ARRAY[original_ids[2], original_ids[1]];
    END IF;
    IF random() < 0.5 THEN
      RETURN ARRAY[original_ids[2], original_ids[1]];
    END IF;
    RETURN original_ids;
  END IF;

  LOOP
    attempts := attempts + 1;
    SELECT array_agg(id ORDER BY random()) INTO candidate
    FROM unnest(original_ids) AS u(id);
    EXIT WHEN (avoid_first IS NULL OR candidate <> avoid_first)
      AND (avoid_second IS NULL OR candidate <> avoid_second);
    IF attempts >= 32 THEN
      -- For total >= 3, at least one of the three cyclic rotations avoids both forbidden orders.
      candidate := original_ids[2:total] || ARRAY[original_ids[1]];
      IF (avoid_first IS NOT NULL AND candidate = avoid_first)
        OR (avoid_second IS NOT NULL AND candidate = avoid_second) THEN
        candidate := original_ids[3:total] || original_ids[1:2];
      END IF;
      IF (avoid_first IS NOT NULL AND candidate = avoid_first)
        OR (avoid_second IS NOT NULL AND candidate = avoid_second) THEN
        candidate := original_ids;
      END IF;
      EXIT;
    END IF;
  END LOOP;

  RETURN candidate;
END;
$$;

CREATE OR REPLACE FUNCTION start_exam(owner text, items uuid[]) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  new_exam uuid;
  item_count integer := cardinality(items);
  inserted integer;
BEGIN
  INSERT INTO profiles (user_id) VALUES (owner) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM profiles WHERE user_id = owner FOR UPDATE;
  SELECT id INTO new_exam FROM exam_sessions WHERE user_id = owner AND status = 'draft';
  IF FOUND THEN RETURN new_exam; END IF;
  IF item_count IS NULL OR item_count NOT BETWEEN 1 AND 100 THEN RETURN NULL; END IF;

  INSERT INTO exam_sessions (user_id, question_count) VALUES (owner, item_count) RETURNING id INTO new_exam;
  PERFORM 1 FROM questions q JOIN topics t ON t.id = q.topic_id
    WHERE q.id = ANY(items) AND q.status = 'published' AND t.active ORDER BY q.id FOR SHARE OF q;
  INSERT INTO exam_items (exam_id, position, question_id, knowledge_point_id, question, answer_ids, review)
    SELECT new_exam, x.position - 1, q.id, q.knowledge_point_id,
      jsonb_build_object('id', q.id, 'type', q.type, 'stem', q.stem, 'topicId', q.topic_id, 'options', ord_opts.question_options),
      (SELECT array_agg(a.option_id ORDER BY a.option_id) FROM question_answers a WHERE a.question_id = q.id),
      jsonb_build_object('explanation', e.explanation, 'options', ord_opts.review_options, 'sources', (
        SELECT jsonb_agg(source ORDER BY source->>'title', source->>'location') FROM (
          SELECT DISTINCT jsonb_build_object('title', s.title, 'url', s.url, 'location', ev.location) AS source
            FROM question_evidence ev JOIN sources s ON s.id = ev.source_id WHERE ev.question_id = q.id
        ) AS distinct_sources
      ))
    FROM unnest(items) WITH ORDINALITY AS x(id, position)
    JOIN questions q ON q.id = x.id
    JOIN topics t ON t.id = q.topic_id AND t.active
    JOIN question_explanations e ON e.question_id = q.id
    CROSS JOIN LATERAL (
      WITH bank AS (
        SELECT array_agg(o.id ORDER BY o.position) AS ids
        FROM question_options o
        WHERE o.question_id = q.id
      ),
      shuffled AS MATERIALIZED (
        SELECT so.option_id, so.ord
        FROM bank, unnest(shuffle_option_order(bank.ids, bank.ids, NULL)) WITH ORDINALITY AS so(option_id, ord)
      )
      SELECT
        (SELECT jsonb_agg(jsonb_build_object('id', o.id, 'text', o.text) ORDER BY s.ord)
          FROM shuffled s JOIN question_options o ON o.question_id = q.id AND o.id = s.option_id) AS question_options,
        (SELECT jsonb_agg(jsonb_build_object('id', o.id, 'text', o.text, 'rationale', o.rationale) ORDER BY s.ord)
          FROM shuffled s JOIN question_options o ON o.question_id = q.id AND o.id = s.option_id) AS review_options
    ) ord_opts
    WHERE q.status = 'published';
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted <> item_count THEN
    DELETE FROM exam_sessions WHERE id = new_exam;
    RETURN NULL;
  END IF;
  RETURN new_exam;
END;
$$;

CREATE OR REPLACE FUNCTION replay_exam(owner text, source uuid) RETURNS TABLE (exam_id uuid, outcome text)
LANGUAGE plpgsql AS $$
DECLARE
  original exam_sessions%ROWTYPE;
  draft exam_sessions%ROWTYPE;
  new_exam uuid;
  original_order smallint[];
  replay_order smallint[];
BEGIN
  PERFORM 1 FROM profiles WHERE user_id = owner FOR UPDATE;
  SELECT * INTO original FROM exam_sessions WHERE id = source AND user_id = owner AND status = 'submitted';
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::uuid, 'missing'::text; RETURN; END IF;

  SELECT * INTO draft FROM exam_sessions WHERE user_id = owner AND status = 'draft';
  IF FOUND THEN
    IF draft.replay_of = source THEN RETURN QUERY SELECT draft.id, 'ok'::text;
    ELSE RETURN QUERY SELECT NULL::uuid, 'draft'::text;
    END IF;
    RETURN;
  END IF;

  SELECT array_agg(i.position ORDER BY i.position) INTO original_order
  FROM exam_items i JOIN active_bank_questions q ON q.id = i.question_id
  WHERE i.exam_id = source;
  IF original_order IS NULL THEN RETURN QUERY SELECT NULL::uuid, 'retired'::text; RETURN; END IF;
  replay_order := original_order;
  IF cardinality(original_order) > 1 THEN
    -- Sample again if the shuffled order matches the source paper.
    LOOP
      SELECT array_agg(p.position ORDER BY random()) INTO replay_order FROM unnest(original_order) AS p(position);
      EXIT WHEN replay_order <> original_order;
    END LOOP;
  END IF;

  INSERT INTO exam_sessions (user_id, question_count, replay_of)
    VALUES (owner, cardinality(replay_order), source) RETURNING id INTO new_exam;
  INSERT INTO exam_items (exam_id, position, question_id, knowledge_point_id, question, answer_ids, review)
    SELECT new_exam, p.ordinality - 1, i.question_id, i.knowledge_point_id,
      jsonb_set(i.question, '{options}', ord_opts.question_options),
      i.answer_ids,
      jsonb_set(i.review, '{options}', ord_opts.review_options)
    FROM unnest(replay_order) WITH ORDINALITY AS p(position, ordinality)
    JOIN exam_items i ON i.exam_id = source AND i.position = p.position
    CROSS JOIN LATERAL (
      WITH prev AS (
        SELECT array_agg((o->>'id')::uuid ORDER BY opt_ord) AS ids
        FROM jsonb_array_elements(i.question->'options') WITH ORDINALITY AS t(o, opt_ord)
      ),
      bank AS (
        SELECT array_agg(o.id ORDER BY o.position) AS ids
        FROM question_options o
        WHERE o.question_id = i.question_id
      ),
      shuffled AS MATERIALIZED (
        SELECT so.option_id, so.ord
        FROM prev, bank, unnest(shuffle_option_order(prev.ids, prev.ids, bank.ids)) WITH ORDINALITY AS so(option_id, ord)
      )
      SELECT
        (SELECT jsonb_agg(opt.elem ORDER BY s.ord)
          FROM shuffled s
          JOIN jsonb_array_elements(i.question->'options') AS opt(elem)
            ON (opt.elem->>'id')::uuid = s.option_id) AS question_options,
        (SELECT jsonb_agg(opt.elem ORDER BY s.ord)
          FROM shuffled s
          JOIN jsonb_array_elements(i.review->'options') AS opt(elem)
            ON (opt.elem->>'id')::uuid = s.option_id) AS review_options
    ) ord_opts;
  RETURN QUERY SELECT new_exam, 'ok'::text;
END;
$$;
