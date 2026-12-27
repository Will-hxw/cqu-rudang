'use client'

import Link from 'next/link'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { CheckIcon, CrossIcon, ShareIcon, SponsorIcon } from '@/components/icons'
import { Button } from '@/components/ui'
import { messages } from '@/config/messages'
import { siteConfig } from '@/config/site'
import { announcementBoldToken } from '@/features/chat/announcement-format'
import { readStudyPreference, type StudyPreferences, writeStudyPreference } from './preferences'
import {
  isWinterNoticeWaveSeen,
  nextWinterNoticeBoundaryMs,
  parseLocalSeenWaves,
  parseWinterNoticePreview,
  resolveActiveWinterNoticeWave,
  resolveAdjustedNowMs,
  resolveClockOffsetMs,
  resolveManualWinterNoticeWave,
  shouldShowWinterNotice,
  winterNoticeMorningStartMs,
  winterNoticePreferenceKey,
  type WinterNoticeWave,
} from './winter-notice-schedule'

type SnowFlake = {
  x: number
  y: number
  r: number
  vy: number
  vx: number
  phase: number
  swayAmp: number
  swayFreq: number
  opacity: number
  layer: 0 | 1 | 2
  angle: number
  spin: number
}

const winterSvgPalette = {
  light: {
    snowTop: '#FFFFFF',
    snowMid: '#F2F7FD',
    snowBack: '#E1EEF9',
    snowShade: '#C8DDF1',
    snowShadow: 'rgba(84, 118, 160, 0.24)',
    ridgeStroke: 'rgba(255, 255, 255, 0.96)',
    pineFar: '#8BB0A6',
    pineNear: '#58857A',
    starCool: '#5B92E5',
    starWarm: '#D99838',
    starLight: '#FFFFFF',
    snowmanBodyCore: '#FFFFFF',
    snowmanBodyMid: '#F4F8FE',
    snowmanBodyEdge: '#D8E7F7',
    snowmanBodyDeep: '#C0D6EE',
    neckShade: '#B6CDE6',
  },
  dark: {
    snowTop: '#F8FBFF',
    snowMid: '#DCE9F7',
    snowBack: '#B2C8E2',
    snowShade: '#97B4D6',
    snowShadow: 'rgba(3, 8, 20, 0.62)',
    ridgeStroke: 'rgba(255, 255, 255, 0.85)',
    pineFar: '#4E7A72',
    pineNear: '#3B665D',
    starCool: '#9EC5FF',
    starWarm: '#F5C469',
    starLight: '#F3F8FF',
    snowmanBodyCore: '#FFFFFF',
    snowmanBodyMid: '#EDF4FC',
    snowmanBodyEdge: '#CBE0F4',
    snowmanBodyDeep: '#A9C4E2',
    neckShade: '#8FAED2',
  },
} as const

async function copyShareUrl(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to legacy textarea copy when browser blocks async clipboard API.
    }
  }
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, text.length)
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  document.body.removeChild(textarea)
  return copied
}

function createSnowFlakes(width: number, height: number): SnowFlake[] {
  const count = width < 640 ? 44 : 74
  const flakes: SnowFlake[] = []
  for (let i = 0; i < count; i++) {
    const roll = (i * 0.61803398875) % 1
    const layer: 0 | 1 | 2 = roll < 0.5 ? 0 : roll < 0.86 ? 1 : 2
    const r = layer === 0
      ? 1.1 + Math.random() * 1.1
      : layer === 1
        ? 2.3 + Math.random() * 2.0
        : 4.8 + Math.random() * 2.6
    const vy = layer === 0
      ? 13 + Math.random() * 13
      : layer === 1
        ? 25 + Math.random() * 19
        : 21 + Math.random() * 15
    flakes.push({
      x: Math.random() * width,
      y: Math.random() * height,
      r,
      vy,
      vx: (Math.random() - 0.5) * 6,
      phase: Math.random() * Math.PI * 2,
      swayAmp: layer === 0 ? 7 + Math.random() * 8 : 12 + Math.random() * 14,
      swayFreq: 0.45 + Math.random() * 0.65,
      opacity: layer === 0
        ? 0.30 + Math.random() * 0.24
        : layer === 1
          ? 0.50 + Math.random() * 0.34
          : 0.46 + Math.random() * 0.32,
      layer,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.42,
    })
  }
  return flakes
}

function drawCrystalFlake(ctx: CanvasRenderingContext2D, flake: SnowFlake, colorRgb: string) {
  ctx.save()
  ctx.translate(flake.x, flake.y)
  ctx.rotate(flake.angle)
  ctx.strokeStyle = `rgba(${colorRgb}, ${flake.opacity.toFixed(3)})`
  ctx.lineWidth = 0.9
  ctx.lineCap = 'round'
  const arm = flake.r
  const branchPos = arm * 0.56
  const branchLen = arm * 0.34
  for (let k = 0; k < 6; k++) {
    ctx.rotate(Math.PI / 3)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(0, -arm)
    ctx.moveTo(0, -branchPos)
    ctx.lineTo(-branchLen * 0.72, -(branchPos + branchLen * 0.68))
    ctx.moveTo(0, -branchPos)
    ctx.lineTo(branchLen * 0.72, -(branchPos + branchLen * 0.68))
    ctx.stroke()
  }
  ctx.fillStyle = `rgba(255, 255, 255, ${(flake.opacity * 0.9).toFixed(3)})`
  ctx.beginPath()
  ctx.arc(0, 0, 1.05, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawSoftFlake(ctx: CanvasRenderingContext2D, flake: SnowFlake, tintRgb: string) {
  const grad = ctx.createRadialGradient(flake.x, flake.y, 0, flake.x, flake.y, flake.r * 1.45)
  grad.addColorStop(0, `rgba(255, 255, 255, ${flake.opacity.toFixed(3)})`)
  grad.addColorStop(0.55, `rgba(${tintRgb}, ${(flake.opacity * 0.68).toFixed(3)})`)
  grad.addColorStop(1, `rgba(${tintRgb}, 0)`)
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(flake.x, flake.y, flake.r * 1.45, 0, Math.PI * 2)
  ctx.fill()
}

function SnowfallCanvas({ active, resolvedTheme }: { active: boolean; resolvedTheme: 'light' | 'dark' }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!active || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const tintRgb = resolvedTheme === 'dark' ? '216, 234, 255' : '236, 246, 255'
    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    let flakes = createSnowFlakes(width, height)

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      flakes = createSnowFlakes(width, height)
    }

    const renderFrame = (dtSec: number, elapsedSec: number) => {
      ctx.clearRect(0, 0, width, height)
      for (const flake of flakes) {
        if (dtSec > 0) {
          flake.y += flake.vy * dtSec
          flake.x += (flake.vx + Math.sin(elapsedSec * flake.swayFreq + flake.phase) * flake.swayAmp) * dtSec
          flake.angle += flake.spin * dtSec
          if (flake.y - flake.r * 2 > height) {
            flake.y = -flake.r * 2 - Math.random() * 14
            flake.x = Math.random() * width
          }
          if (flake.x < -flake.r * 3) flake.x = width + flake.r * 2
          else if (flake.x > width + flake.r * 3) flake.x = -flake.r * 2
        }
        if (flake.layer === 2) drawCrystalFlake(ctx, flake, tintRgb)
        else drawSoftFlake(ctx, flake, tintRgb)
      }
    }

    resize()
    if (reducedMotion) {
      renderFrame(0, 0)
      window.addEventListener('resize', resize)
      return () => window.removeEventListener('resize', resize)
    }

    let rafId = 0
    let lastTime = performance.now()
    const startTime = lastTime

    const tick = (now: number) => {
      if (!document.hidden) {
        const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
        renderFrame(dtSec, (now - startTime) / 1000)
      }
      lastTime = now
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    window.addEventListener('resize', resize)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [active, resolvedTheme])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  )
}

function SnowBlanketOverlay({ uid, resolvedTheme }: { uid: string; resolvedTheme: 'light' | 'dark' }) {
  const palette = winterSvgPalette[resolvedTheme]
  const shadowId = `${uid}-snow-shadow`
  const backGradId = `${uid}-snow-back`
  const mainGradId = `${uid}-snow-main`
  const lipShadeId = `${uid}-snow-lip`

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 426 70"
      preserveAspectRatio="none"
      className="winter-snow-blanket"
    >
      <defs>
        <filter id={shadowId} x="-8%" y="-25%" width="116%" height="190%">
          <feGaussianBlur stdDeviation="3.8" />
        </filter>
        <linearGradient id={backGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.snowMid} />
          <stop offset="100%" stopColor={palette.snowBack} />
        </linearGradient>
        <linearGradient id={mainGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.snowTop} />
          <stop offset="58%" stopColor={palette.snowTop} />
          <stop offset="86%" stopColor={palette.snowMid} />
          <stop offset="100%" stopColor={palette.snowShade} />
        </linearGradient>
        <linearGradient id={lipShadeId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.snowShade} stopOpacity="0" />
          <stop offset="100%" stopColor={palette.snowShade} stopOpacity="0.62" />
        </linearGradient>
      </defs>

      {/* Soft cool ambient shadow dropped onto the dialog top rim below the draped snow */}
      <path
        d="M 5 45 C 5 28 17 17 36 15 C 68 11 98 16 134 14 C 166 12 186 7 213 7 C 242 7 268 14 306 15 C 338 16 364 13 392 17 C 410 20 421 29 421 42 C 416 45 408 42 400 37 C 388 30 374 34 355 34 C 335 34 322 27 300 30 C 279 33 261 38 238 33 C 218 29 200 31 181 36 C 158 41 139 29 116 32 C 94 35 76 41 55 35 C 38 31 24 36 15 44 C 10 48 6 48 5 45 Z"
        fill={palette.snowShadow}
        transform="translate(0, 5.2)"
        filter={`url(#${shadowId})`}
      />

      {/* Secondary soft snow ridge peeking behind the main crest for volumetric powder depth */}
      <path
        d="M 16 31 C 33 14 60 8 94 12 C 124 15 146 10 178 7 C 206 4 228 4 254 8 C 285 13 310 14 342 10 C 370 7 396 13 411 28 L 411 34 L 16 34 Z"
        fill={`url(#${backGradId})`}
        opacity="0.92"
      />

      {/* Primary organic wind-sculpted snow blanket wrapping softly around the rounded shoulders */}
      <path
        d="M 2 45 C 2 26 15 14 35 12 C 63 9 87 15 119 14 C 153 13 178 5 213 5 C 248 5 274 14 308 15 C 340 15 365 11 391 14 C 411 16 424 27 424 41 C 424 44.5 419 45.2 414 41.5 C 406 35.5 397 30 385 30.5 C 371 31 362 35.5 345 33.5 C 327 31.5 316 25.5 295 28.5 C 274 31.5 259 37 237 32 C 218 28 201 29.5 183 34.5 C 161 40 143 27.5 119 30.5 C 96 33.5 80 39.5 60 34 C 44 29.5 30 33.5 20 41 C 12 46.5 6 48.5 3 46.8 C 2.2 46.3 2 45.6 2 45 Z"
        fill={`url(#${mainGradId})`}
      />

      {/* Subtle cool-blue underside curve giving plump 3D pillow softness */}
      <path
        d="M 7 42 C 19 35 34 29 55 32 C 78 35 95 30.5 120 27.5 C 145 24.5 163 35.5 185 30.5 C 205 26.5 221 25.5 240 29.5 C 261 34.5 276 29.5 297 26.5 C 318 23.5 330 29.5 348 31.5 C 365 33.5 374 28.5 389 28.5 C 401 28.5 410 34 419 39.5 C 415 44.2 408 43.2 401 37.5 C 391 30.5 379 34 360 35 C 340 36 326 27.5 301 29.5 C 277 32.5 262 38 238 33 C 218 29 201 30.5 183 35.5 C 160 40.5 143 28.5 119 31.5 C 95 34.5 79 40 59 35 C 41 30.5 27 35 17 43 C 12 46.2 9 45.2 7 42 Z"
        fill={`url(#${lipShadeId})`}
      />

      {/* Crisp luminous top frost ridge highlight */}
      <path
        d="M 10 29 C 16.5 18 27.5 13.5 41 12.6 C 68 10.6 91 15.8 122 14.8 C 155 13.8 180 6.2 213 6.2 C 246 6.2 272 15 306 15.5 C 337 15.8 361 12 386 14.5 C 399 15.8 410 20 416 30"
        fill="none"
        stroke={palette.ridgeStroke}
        strokeWidth="1.35"
        strokeLinecap="round"
      />

      {/* Delicate frost-crystal glints nestled on the fresh snow */}
      <circle cx="70" cy="22" r="1.2" fill="#FFFFFF" opacity="0.92" />
      <circle cx="144" cy="19" r="0.95" fill="#FFFFFF" opacity="0.86" />
      <circle cx="270" cy="21" r="1.25" fill="#FFFFFF" opacity="0.9" />
      <circle cx="348" cy="22" r="1.0" fill="#FFFFFF" opacity="0.86" />
    </svg>
  )
}

function WinterCrestIllustration({
  wave,
  uid,
  resolvedTheme,
}: {
  wave: WinterNoticeWave
  uid: string
  resolvedTheme: 'light' | 'dark'
}) {
  const palette = winterSvgPalette[resolvedTheme]
  const snowBodyId = `${uid}-body-grad`
  const snowHeadId = `${uid}-head-grad`
  const scarfGradId = `${uid}-scarf-grad`
  const hatGradId = `${uid}-hat-grad`
  const noseGradId = `${uid}-nose-grad`
  const foregroundDriftId = `${uid}-fg-drift`
  const auraGradId = `${uid}-aura-grad`
  const isPostExam = wave === 'post-exam'
  const starColor = isPostExam ? palette.starWarm : palette.starCool

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 380 88"
      className="winter-crest-scene"
    >
      <defs>
        <radialGradient id={auraGradId} cx="50%" cy="55%" r="50%">
          <stop offset="0%" stopColor={isPostExam ? '#FFE8B8' : '#DCEEFF'} stopOpacity={resolvedTheme === 'dark' ? '0.28' : '0.45'} />
          <stop offset="100%" stopColor={isPostExam ? '#FFE8B8' : '#DCEEFF'} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={snowBodyId} cx="35%" cy="27%" r="74%">
          <stop offset="0%" stopColor={palette.snowmanBodyCore} />
          <stop offset="56%" stopColor={palette.snowmanBodyMid} />
          <stop offset="84%" stopColor={palette.snowmanBodyEdge} />
          <stop offset="100%" stopColor={palette.snowmanBodyDeep} />
        </radialGradient>
        <radialGradient id={snowHeadId} cx="34%" cy="26%" r="74%">
          <stop offset="0%" stopColor={palette.snowmanBodyCore} />
          <stop offset="60%" stopColor={palette.snowmanBodyMid} />
          <stop offset="86%" stopColor={palette.snowmanBodyEdge} />
          <stop offset="100%" stopColor={palette.snowmanBodyDeep} />
        </radialGradient>
        <linearGradient id={scarfGradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#C13B4E" />
          <stop offset="55%" stopColor="#9E2537" />
          <stop offset="100%" stopColor="#7A1A28" />
        </linearGradient>
        <linearGradient id={hatGradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#BE3A4D" />
          <stop offset="100%" stopColor="#7F1D2C" />
        </linearGradient>
        <linearGradient id={noseGradId} x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stopColor="#F5A168" />
          <stop offset="100%" stopColor="#D66835" />
        </linearGradient>
        <linearGradient id={foregroundDriftId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={palette.snowTop} />
          <stop offset="100%" stopColor={palette.snowTop} stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Soft luminous winter halo behind the snowman crest */}
      <ellipse cx="190" cy="44" rx="74" ry="34" fill={`url(#${auraGradId})`} />

      {/* Delicate Gemini-style 4-point winter starlight twinkles */}
      <g className="winter-twinkle-a">
        <path
          d="M 134 15 Q 134 22.5 141.5 22.5 Q 134 22.5 134 30 Q 134 22.5 126.5 22.5 Q 134 22.5 134 15 Z"
          fill={starColor}
          opacity="0.88"
        />
      </g>
      <g className="winter-twinkle-b">
        <path
          d="M 248 11 Q 248 17.2 254.2 17.2 Q 248 17.2 248 23.4 Q 248 17.2 241.8 17.2 Q 248 17.2 248 11 Z"
          fill={isPostExam ? '#F7CE7B' : palette.starLight}
          opacity="0.95"
        />
      </g>
      <g className="winter-twinkle-c">
        <path
          d="M 326 24 Q 326 28.5 330.5 28.5 Q 326 28.5 326 33 Q 326 28.5 321.5 28.5 Q 326 28.5 326 24 Z"
          fill={starColor}
          opacity="0.78"
        />
      </g>
      {isPostExam && (
        <g className="winter-twinkle-c">
          <circle cx="154" cy="34" r="1.8" fill="#F5C96F" opacity="0.92" />
          <circle cx="229" cy="30" r="1.6" fill="#F5C96F" opacity="0.88" />
          <circle cx="218" cy="14" r="1.35" fill="#FFF3D2" opacity="0.94" />
        </g>
      )}

      {/* Left miniature frosted evergreen pine pair */}
      <g opacity="0.68">
        <path
          d="M 66 28 C 61 36 56 42 54 46 C 59 45.5 62 45.5 66 45.5 C 70 45.5 73 45.5 78 46 C 76 42 71 36 66 28 Z"
          fill={palette.pineFar}
        />
        <path
          d="M 66 37 C 59 47 52 54 49 59 C 56 58.2 61 58 66 58 C 71 58 76 58.2 83 59 C 80 54 73 47 66 37 Z"
          fill={palette.pineFar}
        />
        <path
          d="M 66 27.6 C 63.5 31.5 61 34.4 59.5 36.2 C 62 35.4 64.2 37 66 36.6 C 67.8 37 70 35.4 72.5 36.2 C 71 34.4 68.5 31.5 66 27.6 Z"
          fill={palette.snowTop}
          opacity="0.95"
        />
      </g>

      <g opacity="0.9">
        <path
          d="M 88 21 C 82.5 30 77 36.5 74.5 40.5 C 80 39.8 84 39.8 88 39.8 C 92 39.8 96 39.8 101.5 40.5 C 99 36.5 93.5 30 88 21 Z"
          fill={palette.pineNear}
        />
        <path
          d="M 88 31 C 80.5 42 73 50 69.5 55 C 76.5 54 82 53.8 88 53.8 C 94 53.8 99.5 54 106.5 55 C 103 50 95.5 42 88 31 Z"
          fill={palette.pineNear}
        />
        <path
          d="M 88 42 C 79 53 70 61 66 65.5 C 74 64.6 81 64.4 88 64.4 C 95 64.4 102 64.6 110 65.5 C 106 61 97 53 88 42 Z"
          fill={palette.pineNear}
        />
        <path
          d="M 88 20.6 C 85.4 25 82.5 28.4 80.5 30.6 C 83.2 29.8 85.8 31.6 88 31 C 90.2 31.6 92.8 29.8 95.5 30.6 C 93.5 28.4 90.6 25 88 20.6 Z"
          fill={palette.snowTop}
        />
        <path
          d="M 76.5 39.6 C 80.5 41.2 84.5 39.2 88 40.6 C 91.5 39.2 95.5 41.2 99.5 39.6 C 97 42.4 93 43.2 88 42.6 C 83 43.2 79 42.4 76.5 39.6 Z"
          fill={palette.snowTop}
          opacity="0.92"
        />
      </g>

      {/* Right miniature frosted evergreen pine & subtle holly berry sprig */}
      <g opacity="0.86">
        <path
          d="M 294 25 C 288.5 34 283 40.5 280.5 44.5 C 286 43.8 290 43.8 294 43.8 C 298 43.8 302 43.8 307.5 44.5 C 305 40.5 299.5 34 294 25 Z"
          fill={palette.pineNear}
        />
        <path
          d="M 294 36 C 286 47 278 56 274 62 C 281.5 61 287.5 60.8 294 60.8 C 300.5 60.8 306.5 61 314 62 C 310 56 302 47 294 36 Z"
          fill={palette.pineNear}
        />
        <path
          d="M 294 24.6 C 291.4 29 288.5 32.3 286.6 34.4 C 289.2 33.7 291.8 35.4 294 34.8 C 296.2 35.4 298.8 33.7 301.4 34.4 C 299.5 32.3 296.6 29 294 24.6 Z"
          fill={palette.snowTop}
        />
      </g>

      {/* Subtle winter holly leaves & glossy berries tucked into the right snow crest */}
      <g transform="translate(263, 57)" opacity="0.94">
        <path d="M 0 3 C -4 -1 -9 -2 -12 1 C -9 4 -5 5 0 3 Z" fill="#4E7C6E" />
        <path d="M 1 3 C 5 -1 10 -1 12 2 C 9 5 5 5 1 3 Z" fill="#629384" />
        <circle cx="-1.5" cy="1.8" r="2.2" fill="#AD2D40" />
        <circle cx="2.6" cy="2.1" r="2.1" fill="#932133" />
        <circle cx="0.6" cy="-0.8" r="2.0" fill="#C43C50" />
        <circle cx="-2.1" cy="1.1" r="0.58" fill="#FFFFFF" opacity="0.9" />
        <circle cx="0.1" cy="-1.5" r="0.52" fill="#FFFFFF" opacity="0.9" />
      </g>

      {/* ===== Centerpiece: Tactile 3D-shaded Gemini-inspired miniature snowman ===== */}
      <g>
        {/* Ground ambient occlusion shadow melting seamlessly into the snow cushion */}
        <ellipse cx="190" cy="65.2" rx="21.5" ry="4.5" fill={palette.snowShadow} opacity="0.88" />

        {/* Left delicate birch twig arm */}
        <g className={isPostExam ? undefined : 'winter-snowman-wave-arm'}>
          {isPostExam ? (
            <path
              d="M 175.5 50.5 C 168 46.5 163 40 159 32.5 M 163.8 40.5 L 158.6 39.2 M 162 36.8 L 163.8 31.4"
              fill="none"
              stroke="#7A5F4D"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <path
              d="M 175 51.5 C 167.8 47.5 163.8 42.5 160.2 36.2 M 164 42.5 L 159.4 41.8 M 162.8 39.4 L 164.8 34.8"
              fill="none"
              stroke="#7A5F4D"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </g>

        {/* Right delicate birch twig arm */}
        {isPostExam ? (
          <path
            d="M 204.5 50.5 C 212 46.5 217 40 221 32.5 M 216.2 40.5 L 221.4 39.2 M 218 36.8 L 216.2 31.4"
            fill="none"
            stroke="#7A5F4D"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path
            d="M 205 52.5 C 211.5 54 216.2 57 219.8 61 M 215.2 56.5 L 219.8 55.8"
            fill="none"
            stroke="#7A5F4D"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Plump lower snowball torso */}
        <ellipse cx="190" cy="53" rx="17.5" ry="14.8" fill={`url(#${snowBodyId})`} />

        {/* Subtle neck ambient shadow cast onto torso */}
        <ellipse cx="190" cy="42.4" rx="11.6" ry="3.3" fill={palette.neckShade} opacity="0.52" />

        {/* Tiny pebble buttons */}
        <circle cx="190" cy="51" r="1.5" fill="#374151" opacity="0.9" />
        <circle cx="190" cy="57.2" r="1.5" fill="#374151" opacity="0.9" />

        {/* Head snowball */}
        <circle cx="190" cy="30.6" r="12.1" fill={`url(#${snowHeadId})`} />

        {/* Cozy knitted winter beanie (gently tilted for lively character) */}
        <g transform="rotate(-9 190 23.5)">
          <path
            d="M 179.4 22.4 C 179.9 13.4 184.7 10.2 190.5 10.2 C 196.3 10.2 200.8 13.7 201.1 22.4 Z"
            fill={`url(#${hatGradId})`}
          />
          <rect x="177.8" y="20.1" width="24.8" height="4.6" rx="2.3" fill="#FAF5EE" />
          <path d="M 181.8 20.9 v 3.1 M 186 20.9 v 3.1 M 190.2 20.9 v 3.1 M 194.4 20.9 v 3.1 M 198.6 20.9 v 3.1" stroke="#DFD1BE" strokeWidth="0.95" strokeLinecap="round" />
          <circle cx="190.6" cy="9.2" r="3.3" fill="#FFFFFF" />
          <circle cx="191.5" cy="9.9" r="2.3" fill="#D5E4F4" opacity="0.48" />
        </g>

        {/* Expressive minimal face */}
        <ellipse cx="182.4" cy="32.2" rx="2.5" ry="1.45" fill="#EE8A95" opacity="0.38" />
        <ellipse cx="197.6" cy="32.2" rx="2.5" ry="1.45" fill="#EE8A95" opacity="0.38" />
        <circle cx="185.5" cy="29.1" r="1.45" fill="#1F2630" />
        <circle cx="194.3" cy="29.1" r="1.45" fill="#1F2630" />
        <circle cx="185" cy="28.55" r="0.5" fill="#FFFFFF" />
        <circle cx="193.8" cy="28.55" r="0.5" fill="#FFFFFF" />

        {/* Sculpted terracotta carrot nose */}
        <path
          d="M 189.6 30.6 Q 196.2 31.2 198.5 32.8 Q 194.9 33.9 189.4 33.2 Z"
          fill={`url(#${noseGradId})`}
        />

        {/* Warm gentle smile */}
        <path
          d="M 186.4 35.2 Q 190 37.6 193.6 35.2"
          fill="none"
          stroke="#313B49"
          strokeWidth="1.15"
          strokeLinecap="round"
        />

        {/* Cozy wrapped winter scarf + softly swaying tail */}
        <g className="winter-scarf-tail">
          <path
            d="M 196.4 41.2 C 200 44.6 202.8 50.4 203.4 56.2 C 201 57.5 198.2 57.3 196.2 56 C 195.8 51.2 194.4 45.8 192.2 42.2 Z"
            fill={`url(#${scarfGradId})`}
          />
          <path d="M 196.7 53.3 L 202.4 53.6" stroke="#F8E8CC" strokeWidth="1.1" strokeLinecap="round" opacity="0.82" />
        </g>
        <path
          d="M 177.9 39.2 C 182.6 43 197.4 43 202.1 39.2 C 203.4 40.7 203.1 43.2 201.3 44.5 C 196.2 47.6 183.8 47.6 178.7 44.5 C 176.9 43.2 176.6 40.7 177.9 39.2 Z"
          fill={`url(#${scarfGradId})`}
        />
        <path
          d="M 182.8 42.6 C 187.5 44.4 192.5 44.4 197.2 42.6"
          fill="none"
          stroke="#F8E8CC"
          strokeWidth="1"
          strokeLinecap="round"
          opacity="0.58"
        />
      </g>

      {/* Soft foreground snow crest blending the snowman & pine bases seamlessly into the snow blanket */}
      <path
        d="M 46 66 C 72 58.5 104 60.5 132 63.5 C 154 65.5 170 61.5 190 62 C 210 62.5 228 65.5 256 62.5 C 282 59.5 310 58.5 336 66.5 L 336 75 L 46 75 Z"
        fill={`url(#${foregroundDriftId})`}
      />
    </svg>
  )
}

const maxTimeoutDelayMs = 2_147_483_647
const remoteWaitFallbackMs = 1_500

export function useWinterNotice({
  userId,
  author,
  initialServerNowMs,
  preferencesValues,
  preferencesReady,
  remoteSettled,
  blocked,
  savePreference,
  flushPreferences,
}: {
  userId: string
  author: boolean
  initialServerNowMs?: number
  preferencesValues: StudyPreferences
  preferencesReady: boolean
  remoteSettled: boolean
  blocked: boolean
  savePreference: (edits: StudyPreferences) => void
  flushPreferences?: () => Promise<void>
}) {
  const storageKey = siteConfig.storageKeys.winterNoticeSeen(userId)
  const allowPreview = author || process.env.NODE_ENV !== 'production'
  const [localSeen, setLocalSeen] = useState<Set<WinterNoticeWave>>(() =>
    parseLocalSeenWaves(readStudyPreference(storageKey)),
  )
  const [activeWave, setActiveWave] = useState<WinterNoticeWave | null>(null)
  const [manualWave, setManualWave] = useState<WinterNoticeWave | null>(null)
  const [previewWave, setPreviewWave] = useState<WinterNoticeWave | null>(null)
  const [remoteFallbackReady, setRemoteFallbackReady] = useState(false)
  const [manualTargetWave, setManualTargetWave] = useState<WinterNoticeWave>(() =>
    resolveManualWinterNoticeWave(initialServerNowMs ?? winterNoticeMorningStartMs),
  )
  const previewConsumedRef = useRef(false)
  const clockOffsetRef = useRef(0)
  const prefsRef = useRef(preferencesValues)
  const localSeenRef = useRef(localSeen)

  useEffect(() => {
    prefsRef.current = preferencesValues
  }, [preferencesValues])

  useEffect(() => {
    localSeenRef.current = localSeen
  }, [localSeen])

  // Calibrate against server timestamp once on mount so drifted phone clocks never miss 07:00 / 15:00.
  useEffect(() => {
    clockOffsetRef.current = resolveClockOffsetMs(initialServerNowMs, Date.now())
  }, [initialServerNowMs])

  // Weak mobile network ceiling: never wait indefinitely for remote preferences if stats/SSR stalls.
  useEffect(() => {
    if (!preferencesReady || remoteSettled || remoteFallbackReady) return
    const timer = setTimeout(() => setRemoteFallbackReady(true), remoteWaitFallbackMs)
    return () => clearTimeout(timer)
  }, [preferencesReady, remoteFallbackReady, remoteSettled])

  // Optional author/dev preview via ?notice_preview=morning|post-exam (never mutates seen state).
  useEffect(() => {
    if (!allowPreview || previewConsumedRef.current || blocked) return
    const requested = parseWinterNoticePreview(window.location.search, allowPreview)
    if (!requested) return
    previewConsumedRef.current = true
    const timer = setTimeout(() => setPreviewWave(requested), 180)
    return () => clearTimeout(timer)
  }, [allowPreview, blocked])

  const canEvaluate = preferencesReady && (remoteSettled || remoteFallbackReady)

  // Real schedule watcher: fires once per wave (07:00+ and 15:00+ Asia/Shanghai) on entry, BFCache pageshow, or tab wakeup.
  useEffect(() => {
    if (!canEvaluate) return

    let showTimer: ReturnType<typeof setTimeout> | null = null
    let boundaryTimer: ReturnType<typeof setTimeout> | null = null

    const clearTimers = () => {
      if (showTimer) {
        clearTimeout(showTimer)
        showTimer = null
      }
      if (boundaryTimer) {
        clearTimeout(boundaryTimer)
        boundaryTimer = null
      }
    }

    const getNow = () => resolveAdjustedNowMs(Date.now(), clockOffsetRef.current)

    const evaluate = (delayMs: number) => {
      clearTimers()
      const now = getNow()
      const nextTarget = resolveManualWinterNoticeWave(now)
      const mergedLocal = parseLocalSeenWaves(readStudyPreference(storageKey))
      for (const seen of localSeenRef.current) mergedLocal.add(seen)
      const nextWave = !blocked && !previewWave && !manualWave
        ? shouldShowWinterNotice(now, prefsRef.current, mergedLocal)
        : null

      if (nextWave) {
        showTimer = setTimeout(() => {
          showTimer = null
          const confirmedNow = getNow()
          setManualTargetWave(resolveManualWinterNoticeWave(confirmedNow))
          const latestLocal = parseLocalSeenWaves(readStudyPreference(storageKey))
          for (const seen of localSeenRef.current) latestLocal.add(seen)
          const confirmed = shouldShowWinterNotice(confirmedNow, prefsRef.current, latestLocal)
          if (confirmed) setActiveWave(confirmed)
        }, delayMs)
        return
      }

      if (nextTarget !== manualTargetWave) {
        showTimer = setTimeout(() => {
          showTimer = null
          setManualTargetWave(resolveManualWinterNoticeWave(getNow()))
        }, delayMs)
      }

      const nextBoundary = nextWinterNoticeBoundaryMs(now)
      if (nextBoundary !== null) {
        const waitMs = Math.min(Math.max(1000, nextBoundary - now + 250), maxTimeoutDelayMs)
        boundaryTimer = setTimeout(() => {
          boundaryTimer = null
          setManualTargetWave(resolveManualWinterNoticeWave(getNow()))
          evaluate(220)
        }, waitMs)
      }
    }

    evaluate(360)

    const onWake = () => {
      if (!document.hidden) evaluate(220)
    }
    const onPageShow = () => {
      evaluate(220)
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onWake)
    return () => {
      clearTimers()
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onWake)
    }
  }, [blocked, canEvaluate, localSeen, manualTargetWave, manualWave, preferencesValues, previewWave, storageKey])

  const openManual = useCallback(() => {
    const now = resolveAdjustedNowMs(Date.now(), clockOffsetRef.current)
    const target = resolveManualWinterNoticeWave(now)
    setManualTargetWave(target)
    setManualWave(target)
  }, [])

  const dismiss = useCallback(() => {
    if (previewWave) {
      setPreviewWave(null)
      return
    }
    const waveToMark = manualWave ?? activeWave
    setManualWave(null)
    setActiveWave(null)
    if (!waveToMark) return
    const now = resolveAdjustedNowMs(Date.now(), clockOffsetRef.current)
    const liveWave = resolveActiveWinterNoticeWave(now)
    if (waveToMark !== activeWave && liveWave !== waveToMark) return
    const mergedLocal = parseLocalSeenWaves(readStudyPreference(storageKey))
    for (const seen of localSeenRef.current) mergedLocal.add(seen)
    if (isWinterNoticeWaveSeen(waveToMark, prefsRef.current, mergedLocal)) return
    mergedLocal.add(waveToMark)
    localSeenRef.current = mergedLocal
    setLocalSeen(mergedLocal)
    writeStudyPreference(storageKey, [...mergedLocal])
    savePreference({ [winterNoticePreferenceKey(waveToMark)]: true })
    void flushPreferences?.()
  }, [activeWave, flushPreferences, manualWave, previewWave, savePreference, storageKey])

  const visibleWave: WinterNoticeWave | null = previewWave
    ? (blocked ? null : previewWave)
    : manualWave
      ? manualWave
      : activeWave && !blocked && !isWinterNoticeWaveSeen(activeWave, preferencesValues, localSeen)
        ? activeWave
        : null

  const currentScheduledWave = activeWave ?? (
    manualTargetWave === 'post-exam'
      ? 'post-exam'
      : resolveActiveWinterNoticeWave(initialServerNowMs ?? winterNoticeMorningStartMs)
  )
  const hasUnseenWave = preferencesReady
    && currentScheduledWave !== null
    && !isWinterNoticeWaveSeen(currentScheduledWave, preferencesValues, localSeen)

  return {
    wave: visibleWave,
    manualTargetWave,
    hasUnseenWave,
    openManual,
    dismiss,
  }
}

function renderBoldInline(text: string) {
  const parts = text.split(announcementBoldToken)
  if (parts.length <= 1) return text
  return parts.map((part, index) => {
    if (index % 2 === 0) return part
    return (
      <strong key={index} className="font-semibold text-ink-primary">
        {part.slice(2, -2)}
      </strong>
    )
  })
}

export function WinterNoticeModal({
  wave,
  resolvedTheme,
  onDismiss,
  onOpenSponsor,
}: {
  wave: WinterNoticeWave | null
  resolvedTheme: 'light' | 'dark'
  onDismiss: () => void
  onOpenSponsor: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')
  const uid = useId().replace(/:/g, '')
  const titleId = `${uid}-title`
  const descId = `${uid}-desc`

  const clearCopyTimer = useCallback(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (wave) {
      if (!dialog.open) {
        dialog.showModal()
        dialog.focus({ preventScroll: true })
      }
      const prewarm = new window.Image()
      prewarm.src = siteConfig.assets.sponsorQr
    } else if (dialog.open) {
      dialog.close()
    }
    return () => {
      clearCopyTimer()
      if (dialog.open) dialog.close()
    }
  }, [clearCopyTimer, wave])

  const handleDismiss = useCallback(() => {
    clearCopyTimer()
    setCopyState('idle')
    onDismiss()
  }, [clearCopyTimer, onDismiss])

  const handleOpenSponsor = useCallback(() => {
    clearCopyTimer()
    setCopyState('idle')
    onOpenSponsor()
  }, [clearCopyTimer, onOpenSponsor])

  const handleShare = useCallback(async () => {
    const ok = await copyShareUrl(siteConfig.url)
    clearCopyTimer()
    if (ok) {
      setCopyState('copied')
      resetTimerRef.current = setTimeout(() => setCopyState('idle'), 3600)
      return
    }
    setCopyState('manual')
  }, [clearCopyTimer])

  if (!wave) return null

  const copy = messages.winterNotice.waves[wave]

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="winter-notice-dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault()
        handleDismiss()
      }}
    >
      <SnowfallCanvas active={Boolean(wave)} resolvedTheme={resolvedTheme} />

      <div
        className="relative z-10 flex h-full w-full overflow-y-auto overscroll-contain px-2.5 pt-17 pb-2.5 sm:px-6 sm:pt-20 sm:pb-6"
        onClick={(event) => {
          if (event.target === event.currentTarget) handleDismiss()
        }}
      >
        <div className="relative my-auto mx-auto w-full sm:max-w-[500px]">
          <div className="winter-notice-card" data-wave={wave}>
            <SnowBlanketOverlay uid={uid} resolvedTheme={resolvedTheme} />
            <WinterCrestIllustration wave={wave} uid={uid} resolvedTheme={resolvedTheme} />

            {/* Subtle frosted close button aligned cleanly below the top snow shoulder */}
            <button
              type="button"
              aria-label={messages.winterNotice.closeAria}
              onClick={handleDismiss}
              className="winter-notice-close tactile"
            >
              <CrossIcon />
            </button>

            <div className="winter-notice-body">
              <header className="text-center">
                <span className="winter-notice-pill inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium tracking-wide">
                  <span
                    aria-hidden="true"
                    className={[
                      'w-1.5 h-1.5 rounded-full',
                      wave === 'post-exam' ? 'bg-missed-ink' : 'bg-selected-ink',
                    ].join(' ')}
                  />
                  <span>{copy.eyebrow}</span>
                </span>
                <h2
                  id={titleId}
                  className="editorial-title m-0 mt-3 text-page-title font-bold text-ink-primary"
                >
                  {copy.title}
                </h2>
              </header>

              <div id={descId} className="editorial-prose mt-5 flex flex-col gap-3.5 text-left text-body text-ink-body">
                <p className="m-0">{renderBoldInline(copy.lead)}</p>

                <p className="m-0">{renderBoldInline(copy.sponsorNote)}</p>

                <section className="winter-notice-plan px-4 py-3.5 flex flex-col gap-2">
                  <h3 className="editorial-title m-0 text-control font-bold text-ink-primary">
                    {copy.planTitle}
                  </h3>
                  <ul className="m-0 p-0 list-none flex flex-col gap-2 text-control leading-[1.72] text-ink-body">
                    {copy.planItems.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <span
                          aria-hidden="true"
                          className="winter-notice-plan-dot mt-2 w-1.5 h-1.5 rounded-full shrink-0"
                        />
                        <span>{renderBoldInline(item)}</span>
                      </li>
                    ))}
                  </ul>
                </section>

                <p className="editorial-signature m-0 pt-0.5 text-right text-meta text-ink-secondary font-medium">
                  {messages.winterNotice.signature}
                </p>
              </div>

              <div className="mt-auto pt-5 flex flex-col gap-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <Button
                    variant="surface"
                    size="md"
                    className={[
                      'h-10.5 w-full rounded-control text-control',
                      copyState === 'copied' ? '!bg-correct-fill !text-correct-ink' : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => void handleShare()}
                  >
                    {copyState === 'copied' ? <CheckIcon /> : <ShareIcon />}
                    <span>
                      {copyState === 'copied'
                        ? messages.winterNotice.shareCopiedButton
                        : messages.winterNotice.shareButton}
                    </span>
                  </Button>

                  <Button
                    variant="surface"
                    size="md"
                    className="h-10.5 w-full rounded-control text-control"
                    onClick={handleOpenSponsor}
                  >
                    <SponsorIcon />
                    <span>{messages.winterNotice.sponsorButton}</span>
                  </Button>
                </div>

                {copyState !== 'idle' && (
                  <p
                    role="status"
                    className={[
                      'm-0 text-center text-xs leading-relaxed',
                      copyState === 'copied' ? 'text-correct-ink font-medium' : 'text-ink-secondary',
                    ].join(' ')}
                  >
                    {copyState === 'copied' ? (
                      messages.winterNotice.shareCopiedHint
                    ) : (
                      <>
                        {messages.winterNotice.shareManualHint}{' '}
                        <Link
                          href={siteConfig.routes.share}
                          className="text-selected-ink font-medium underline underline-offset-2"
                          onClick={handleDismiss}
                        >
                          {messages.winterNotice.sharePageLink}
                        </Link>
                      </>
                    )}
                  </p>
                )}

                <Button
                  variant="cta"
                  size="lg"
                  className="h-11.5 w-full rounded-control font-medium"
                  onClick={handleDismiss}
                >
                  {copy.dismissButton}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  )
}
