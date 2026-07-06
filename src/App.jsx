import { useEffect, useRef } from 'react'
import Lenis from 'lenis'
import { motion, useScroll, useSpring } from 'framer-motion'
import AboutNav from './components/AboutNav'
import CinematicHero from './components/CinematicHero'
import CinematicStory from './components/CinematicStory'
import BookJourney from './components/BookJourney'
import MediaConversations from './components/MediaConversations'
import Author from './components/Author'
import AboutStats from './components/AboutStats'
import AboutFooter from './components/AboutFooter'

// ─────────────────────────────────────────────────────────────────────────────
// HERO / BOOK SCROLL FEEL — tune these after client testing without touching logic.
// They ONLY affect the storytelling section where the fixed book is visible; every
// section below the story keeps Lenis' default wheelMultiplier of 1 (untouched).
//
//   BOOK_SCROLL_MULTIPLIER   Lenis wheelMultiplier while the book is on screen.
//                            1 = default. Lower = less page travel per wheel/trackpad
//                            gesture (more controlled). Raise toward 1 for more travel.
//   BOOK_PROFILE    Hero/book feel, preserved before the 2017 beat.
//   STORY_PROFILE   Controlled profile for 2017 through the end of the story.
//   MEDIA_PROFILE   More deliberate profile for conversation-card storytelling.
// ─────────────────────────────────────────────────────────────────────────────
const BOOK_SCROLL_MULTIPLIER = 0.75
const NARRATIVE_STORY_START_PROGRESS = 0.2 // CinematicStory scene B: 2017
const STORY_RAMP_IN_VIEWPORTS = 0.4
const STORY_MEDIA_RAMP_VIEWPORTS = 0.35
const MEDIA_RAMP_OUT_VIEWPORTS = 0.8

const BOOK_PROFILE = {
  wheel: BOOK_SCROLL_MULTIPLIER,
  touch: 1,
  inertia: 1.4,
  lerp: 0.1,
  syncTouch: true,
}

const STORY_PROFILE = {
  wheel: 0.6,
  touch: 1,
  inertia: 1.55,
  lerp: 0.085,
  syncTouch: true,
}

const MEDIA_PROFILE = {
  wheel: 0.55,
  touch: 1,
  inertia: 1.5,
  lerp: 0.09,
  syncTouch: true,
}

const DEFAULT_PROFILE = {
  wheel: 1,
  touch: 1,
  inertia: 1.4,
  lerp: 0.1,
  syncTouch: false,
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))
const mix = (from, to, t) => from + (to - from) * clamp(t, 0, 1)
const mixProfile = (from, to, t) => ({
  wheel: mix(from.wheel, to.wheel, t),
  touch: mix(from.touch, to.touch, t),
  inertia: mix(from.inertia, to.inertia, t),
  lerp: mix(from.lerp, to.lerp, t),
  syncTouch: t >= 1 ? to.syncTouch : from.syncTouch,
})

const scrollProfile = (y, metrics) => {
  if (!metrics || y < metrics.storyStart) return BOOK_PROFILE
  if (y < metrics.storyStart + metrics.storyRampIn) {
    return mixProfile(
      BOOK_PROFILE,
      STORY_PROFILE,
      (y - metrics.storyStart) / metrics.storyRampIn
    )
  }
  if (y < metrics.mediaStart - metrics.storyMediaRamp) return STORY_PROFILE
  if (y < metrics.mediaStart + metrics.storyMediaRamp) {
    return mixProfile(
      STORY_PROFILE,
      MEDIA_PROFILE,
      (y - (metrics.mediaStart - metrics.storyMediaRamp)) / (metrics.storyMediaRamp * 2)
    )
  }
  if (y < metrics.authorStart - metrics.mediaRampOut) return MEDIA_PROFILE
  if (y < metrics.authorStart) {
    return mixProfile(
      MEDIA_PROFILE,
      DEFAULT_PROFILE,
      (y - (metrics.authorStart - metrics.mediaRampOut)) / metrics.mediaRampOut
    )
  }
  return DEFAULT_PROFILE
}

// ─────────────────────────────────────────────────────────────────────────────
// HERO / STORY MOBILE TOUCH FEEL — mobile-only, and scoped to the controlled story zone
// as the wheel damping. Native touch scrolling
// is kept everywhere on the page EXCEPT that zone, where Lenis touch smoothing is
// switched on at runtime so a hard flick can't fling through the tall, scroll-scrubbed
// narrative. The switch is driven by `journey` progress and only ever flips while the
// finger is UP (lenis.isTouching gate), so a gesture never changes mode mid-swipe. It
// is disabled entirely under prefers-reduced-motion. Direct finger tracking stays 1:1
// (touchMultiplier is left at Lenis' default of 1) — only the post-release flick
// momentum is tamed.
//
//   BOOK_TOUCH_SYNC     master switch. false = native touch everywhere (original
//                       behaviour, nothing changes). true = smooth touch in the zone.
//   BOOK_TOUCH_INERTIA  Lenis `touchInertiaExponent` while smoothing is active. Lenis'
//                       default is 1.7; lower = shorter flick throw (more controlled).
//   BOOK_TOUCH_LERP     Lenis `syncTouchLerp` — smoothing of the post-release glide.
//                       Lenis' default is 0.075; higher = snappier settle (less floaty).
// ─────────────────────────────────────────────────────────────────────────────
const BOOK_TOUCH_SYNC = true
const BOOK_TOUCH_INERTIA = 1.4
const BOOK_TOUCH_LERP = 0.1

// ─────────────────────────────────────────────────────────────────────────────
// GUIDED STORYTELLING — Milestone Settling Controller (V1)
//
// Additive layer that refines the final resting position after natural gesture
// end. Does NOT modify user input, Lenis config, zone profiles, or any
// Framer Motion animation mapping. The existing scroll pipeline runs unchanged.
//
//   HOW IT WORKS
//   1. Milestone Registry  — computed scroll-Y positions for primary narrative
//      milestones, derived from the same progress constants used in
//      CinematicStory and MediaConversations. Recomputed on resize.
//   2. Gesture-End Detector — a passive debounce on Lenis scroll updates. When
//      no scroll activity occurs for ~150 ms the gesture is considered ended.
//   3. Settle Executor       — finds the nearest milestone and, if the user
//      isn't already within one beat-height, glides there via lenis.scrollTo
//      with a smooth ease-out. Any new scroll input instantly cancels the
//      settle (lenis.stop).
// ─────────────────────────────────────────────────────────────────────────────

// Scene windows — mirrors CinematicStory's constants exactly.
const STORY_SCENE_WINDOWS = [
  [0.0, 0.2],    // A · The Imbalance
  [0.2, 0.4],    // B · The Crisis (2017)
  [0.4, 0.5333], // C · The Choice
  [0.5333, 0.6667], // D · The Pillars
  [0.6667, 0.8], // E · The Reversal
  [0.8, 1.0],    // F · The Manual
]
const STORY_FRAMES_PER_SCENE = { 0: 3, 1: 3, 2: 2, 3: 2, 4: 2, 5: 3 } // Σ = 15

// Media card centers — mirrors MediaConversations' activePos stops.
const MEDIA_CARD_CENTERS = [0.075, 0.38, 0.72]

// Easing for settle animation — smooth ease-out consistent with site's motion
// language ([0.16, 1, 0.3, 1] variant, slightly more subtle).
const SETTLE_EASING = (t) => 1 - Math.pow(1 - t, 3)

export default function App() {
  const { scrollY, scrollYProgress } = useScroll()
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 30, mass: 0.4 })

  // One continuous progress value across the hero + story. The single book reads
  // this raw (no spring — Lenis already smooths native scroll) so it travels from
  // the hero into the story with no seam, jump, or dead zone.
  const journeyRef = useRef(null)
  const lenisRef = useRef(null)
  const { scrollYProgress: journey } = useScroll({
    target: journeyRef,
    offset: ['start start', 'end end'],
  })

  useEffect(() => {
    // syncTouch starts FALSE so the whole page uses native touch by default; it is
    // toggled true only inside the book zone (see the effect below). touchMultiplier
    // stays 1 (finger tracking 1:1). syncTouchLerp / touchInertiaExponent are only
    // consumed by Lenis while syncTouch is active, so setting them here safely tunes
    // ONLY the in-zone touch feel and never affects wheel or native scrolling.
    const lenis = new Lenis({
      duration: 1.15,
      smoothWheel: true,
      syncTouch: false,
      touchMultiplier: 1,
      syncTouchLerp: BOOK_TOUCH_LERP,
      touchInertiaExponent: BOOK_TOUCH_INERTIA,
    })
    lenisRef.current = lenis
    let id
    const raf = (time) => {
      lenis.raf(time)
      id = requestAnimationFrame(raf)
    }
    id = requestAnimationFrame(raf)

    const onClick = (e) => {
      const a = e.target.closest('a[href^="#"]')
      if (!a) return
      const href = a.getAttribute('href')
      if (href.length < 2) return
      const el = document.querySelector(href)
      if (el) {
        e.preventDefault()
        lenis.scrollTo(el, { offset: 0 })
      }
    }
    document.addEventListener('click', onClick)

    return () => {
      cancelAnimationFrame(id)
      document.removeEventListener('click', onClick)
      lenis.destroy()
      lenisRef.current = null
    }
  }, [])

  // Scroll feel — ONLY for the hero/book storytelling section. That region is very
  // tall, so with the default wheelMultiplier a single wheel/trackpad gesture flung
  // the page too far and the story felt jumpy/over-sensitive. While the book is on
  // screen we damp the per-gesture travel, then ease back to the default so every
  // section below the story scrolls exactly as before (see the tuning constants at
  // the top of this file). Lenis reads wheelMultiplier live from its VirtualScroll on
  // each wheel event, so this switches instantly and never needs the instance to be
  // recreated. Trackpad and mouse wheel both flow through the same handler, so both
  // desktop inputs are covered.
  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let metrics = null

    const readMetrics = () => {
      const story = document.getElementById('about')
      const media = document.getElementById('media')
      const author = document.getElementById('author')
      if (!story || !media || !author) return null

      const storyScrollable = Math.max(1, story.offsetHeight - window.innerHeight)
      const storyStart = story.offsetTop + storyScrollable * NARRATIVE_STORY_START_PROGRESS
      const mediaStart = media.offsetTop
      const authorStart = author.offsetTop
      const storyRampIn = window.innerHeight * STORY_RAMP_IN_VIEWPORTS
      const storyMediaRamp = Math.min(
        window.innerHeight * STORY_MEDIA_RAMP_VIEWPORTS,
        Math.max(1, (authorStart - storyStart) * 0.08)
      )
      const mediaRampOut = Math.min(
        window.innerHeight * MEDIA_RAMP_OUT_VIEWPORTS,
        Math.max(1, (authorStart - mediaStart) * 0.25)
      )

      return { storyStart, mediaStart, authorStart, storyRampIn, storyMediaRamp, mediaRampOut }
    }

    // Lenis reads wheelMultiplier live from VirtualScroll on each wheel event.
    const setWheelMultiplier = (m) => {
      const lenis = lenisRef.current
      if (!lenis) return
      if (lenis.virtualScroll?.options) lenis.virtualScroll.options.wheelMultiplier = m
      if (lenis.options) lenis.options.wheelMultiplier = m
    }

    // Apply the active zone's touch profile. Two safety rails:
    //  • Never switch while a finger is down (lenis.isTouching) — a swipe can't change
    //    mode under the user's finger; the pending state applies on the next update
    //    once the gesture ends. Toggling only between gestures is jump-free because
    //    Lenis keeps its internal scroll synced to the real scroll while native/idle.
    //  • Respect prefers-reduced-motion and the BOOK_TOUCH_SYNC master switch: when
    //    either opts out, syncTouch stays false → native touch everywhere.
    // The default profile turns syncTouch off again for Author and lower sections.
    const setTouchProfile = (profile) => {
      const lenis = lenisRef.current
      if (!lenis || !lenis.options) return
      if (lenis.isTouching) return // don't flip mode during an active gesture
      const wantSync =
        BOOK_TOUCH_SYNC && !reduceMotion.matches && profile.syncTouch
      if (lenis.options.syncTouch !== wantSync) lenis.options.syncTouch = wantSync

      if (lenis.virtualScroll?.options) {
        lenis.virtualScroll.options.touchMultiplier = profile.touch
      }
      lenis.options.touchMultiplier = profile.touch
      lenis.options.touchInertiaExponent = profile.inertia
      lenis.options.syncTouchLerp = profile.lerp
    }

    const apply = (y) => {
      const profile = scrollProfile(y, metrics)
      setWheelMultiplier(profile.wheel)
      setTouchProfile(profile)
    }

    const updateMetrics = () => {
      metrics = readMetrics()
      apply(window.scrollY)
    }

    updateMetrics()
    const resizeId = requestAnimationFrame(updateMetrics)
    window.addEventListener('resize', updateMetrics)
    const unsub = scrollY.on('change', apply)
    // Re-evaluate if the user's reduced-motion preference changes at runtime.
    const onReduceMotionChange = () => apply(window.scrollY)
    reduceMotion.addEventListener?.('change', onReduceMotionChange)

    return () => {
      cancelAnimationFrame(resizeId)
      window.removeEventListener('resize', updateMetrics)
      unsub()
      reduceMotion.removeEventListener?.('change', onReduceMotionChange)
    }
  }, [scrollY])

  // ───────────────────────────────────────────────────────────────────────────
  // GUIDED STORYTELLING — gesture-end detection + milestone settling.
  // Purely additive: does not touch Lenis config, zone tuning, or any
  // animation. It only refines the resting scroll position after a natural
  // gesture end, using Lenis's own scrollTo (smooth + interruptible).
  // Disabled entirely under prefers-reduced-motion.
  // ───────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (reduceMotion.matches) return

    const lenis = lenisRef.current
    if (!lenis) return

    // ── Milestone registry ──────────────────────────────────────────────────
    // Computes scroll-Y positions of primary narrative milestones from the
    // actual DOM + the same progress constants the animations use. Returns a
    // sorted list of [milestoneY, beatHeightForThisZone] pairs so the skip
    // threshold can scale with the local storytelling density.
    const readMilestones = () => {
      const vh = window.innerHeight
      const ms = []

      // Hero fully visible — story not yet begun.
      ms.push({ y: 0, beat: vh })

      // CinematicStory milestones — one hold-center per key beat, derived from
      // the scene windows and frameAt midpoint math.
      const story = document.getElementById('about')
      if (story) {
        const storyScrollable = Math.max(1, story.offsetHeight - vh)
        const storyTop = story.offsetTop

        // Hold-center of frame i inside scene s, in scene-local progress.
        // Mirrors CinematicStory's frameAt(i,k): slot = 1/k, hold runs
        // [inEnd, outStart], so its midpoint is the most "complete" reading.
        const frameHoldLocal = (i, k) => {
          const slot = 1 / k
          const s = i * slot
          const e = (i + 1) * slot
          const f = 0.22 * slot
          const inEnd = i === 0 ? 0 + f : s // first frame fades in from scene start
          const outStart = i === k - 1 ? 1 : e // last frame holds to scene end
          return (inEnd + outStart) / 2
        }

        STORY_SCENE_WINDOWS.forEach(([a, b], sceneIdx) => {
          const width = b - a
          const k = STORY_FRAMES_PER_SCENE[sceneIdx]
          // Pick the most narratively weighty frame in each scene for V1 (the
          // first frame establishes the scene; for some scenes the closing
          // frame carries the key statement). We register the midpoint frame
          // and the closing frame so a user never lands mid-scene-crossfade.
          const pickFrames = k === 2 ? [0, 1] : [0, Math.floor(k / 2), k - 1]
          pickFrames.forEach((i) => {
            const g = a + frameHoldLocal(i, k) * width
            ms.push({ y: storyTop + g * storyScrollable, beat: storyScrollable / 15 })
          })
        })
      }

      // MediaConversations milestones — card centers.
      const media = document.getElementById('media')
      if (media) {
        const mediaScrollable = Math.max(1, media.offsetHeight - vh)
        const mediaTop = media.offsetTop
        MEDIA_CARD_CENTERS.forEach((p) => {
          ms.push({ y: mediaTop + p * mediaScrollable, beat: mediaScrollable / 3 })
        })
      }

      ms.sort((p, q) => p.y - q.y)
      return ms
    }

    let milestones = readMilestones()

    // ── Gesture-end detection + settling ────────────────────────────────────
    // A debounce on Lenis scroll updates. The threshold is derived from
    // Lenis's own easing duration, so it tracks the smoothing the user feels.
    const settleThreshold = Math.max(120, (lenis.options.duration || 1.1) * 150)
    let settleTimer = null
    let settling = false
    let programmatic = false // anchor-link / external scrollTo bypass

    const cancelSettle = () => {
      if (settling) {
        settling = false
        lenis.stop()
      }
      if (settleTimer) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
    }

    const scheduleSettle = () => {
      if (programmatic || reduceMotion.matches) return
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(performSettle, settleThreshold)
    }

    const performSettle = () => {
      settleTimer = null
      if (programmatic || reduceMotion.matches || milestones.length === 0) return

      const y = window.scrollY
      // Nearest milestone (binary-friendly linear scan is fine for ~15 entries).
      let nearest = milestones[0]
      let bestDist = Math.abs(y - nearest.y)
      for (let i = 1; i < milestones.length; i++) {
        const d = Math.abs(y - milestones[i].y)
        if (d < bestDist) {
          bestDist = d
          nearest = milestones[i]
        }
      }

      // Skip if the user is already within one beat-height of a milestone —
      // they intentionally stopped close to a complete state. Threshold is
      // derived from the local storytelling density, not an arbitrary vh.
      if (bestDist < nearest.beat * 0.5) return
      // Never settle for a trivial hop (< 1.5vh) — would feel twitchy.
      if (bestDist < window.innerHeight * 0.015) return

      // Duration scales naturally with travel distance (vh). Close hops are
      // snappy; longer ones are cinematic. Capped so it never feels slow.
      const distVh = bestDist / window.innerHeight
      const duration = Math.min(800, 220 + distVh * 95)

      settling = true
      programmatic = true // guard: our own scrollTo must not re-trigger this
      lenis.scrollTo(nearest.y, {
        duration: duration / 1000,
        easing: SETTLE_EASING,
        onComplete: () => {
          settling = false
          programmatic = false
        },
        onCancel: () => {
          settling = false
          // small grace so the cancelling gesture isn't misread as programmatic
          setTimeout(() => {
            programmatic = false
          }, 30)
        },
      })
    }

    // Observe Lenis scroll updates. Each update = user is still interacting,
    // so cancel any in-flight settle and re-arm the debounce. lenis.on('scroll')
    // fires for BOTH user-driven and programmatic scrolls; the `programmatic`
    // flag keeps our own settle from re-triggering itself.
    const onLenisScroll = () => {
      if (programmatic) return // our own animation — don't interrupt ourselves
      cancelSettle()
      scheduleSettle()
    }
    lenis.on('scroll', onLenisScroll)

    // Native scroll listener covers edge cases (keyboard, non-Lenis scrolls).
    const onNativeScroll = () => {
      if (programmatic) return
      cancelSettle()
      scheduleSettle()
    }
    window.addEventListener('scroll', onNativeScroll, { passive: true })

    // Pointer/keyboard activity = active user intent. Cancel any settle so
    // control returns instantly.
    const onUserInput = () => {
      if (programmatic) return
      cancelSettle()
    }
    window.addEventListener('wheel', onUserInput, { passive: true })
    window.addEventListener('touchstart', onUserInput, { passive: true })
    window.addEventListener('keydown', onUserInput, { passive: true })

    // Recompute milestones on resize; cancel any in-flight settle first.
    let resizeTimer = null
    const onResize = () => {
      cancelSettle()
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        milestones = readMilestones()
      }, 150)
    }
    window.addEventListener('resize', onResize)

    // Expose a hook for anchor-link clicks to mark programmatic scrolling so
    // they aren't treated as gesture-ends. The click handler in the Lenis
    // effect already calls lenis.scrollTo; we wrap lenis.scrollTo here.
    const origScrollTo = lenis.scrollTo.bind(lenis)
    lenis.scrollTo = (target, opts) => {
      programmatic = true
      cancelSettle()
      const restore = () => {
        programmatic = false
      }
      const wrapped = {
        ...(opts || {}),
        onComplete: () => {
          opts?.onComplete?.()
          restore()
        },
        onCancel: () => {
          opts?.onCancel?.()
          restore()
        },
      }
      return origScrollTo(target, wrapped)
    }

    return () => {
      cancelSettle()
      clearTimeout(resizeTimer)
      lenis.off('scroll', onLenisScroll)
      window.removeEventListener('scroll', onNativeScroll)
      window.removeEventListener('wheel', onUserInput)
      window.removeEventListener('touchstart', onUserInput)
      window.removeEventListener('keydown', onUserInput)
      window.removeEventListener('resize', onResize)
      // Restore the original scrollTo.
      lenis.scrollTo = origScrollTo
    }
  }, [])

  return (
    <div className="grain relative">
      {/* cinematic scroll-progress bar */}
      <motion.div
        style={{ scaleX: progress }}
        className="fixed top-0 left-0 right-0 h-[3px] bg-forest origin-left z-[60]"
      />
      <AboutNav />
      {/* the single persistent storytelling book — direct child of the
          untransformed root so position:fixed stays viewport-relative */}
      <BookJourney p={journey} />
      <main>
        {/* hero + story share one scroll context that drives the book */}
        <div ref={journeyRef}>
          <CinematicHero />
          <CinematicStory />
        </div>
        <MediaConversations />
        <Author />
        <AboutStats />
      </main>
      <AboutFooter />
    </div>
  )
}
