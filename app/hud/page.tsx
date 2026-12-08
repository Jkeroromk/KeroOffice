import LunaHud from '@/components/hud/LunaHud'

// The Luna HUD: a portrait (1080×1920) screen that stays on all day, for the owner's second monitor.
// Open /hud in a browser there (signed in) and go full screen. Data: /api/home/hud (lib/home/luna.ts).
export default function HudPage() {
  return <LunaHud />
}
