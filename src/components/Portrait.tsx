import { Axe, Crosshair, Hexagon, Shield, Skull, Sparkles, UserRound } from 'lucide-react';
import type { CreatureLook, CreatureStyle } from '../engine/types';

const STYLE_ICON: Record<CreatureStyle, typeof Shield> = {
  hero: Shield, rogue: Crosshair, mage: Sparkles, trooper: Axe, brute: Skull, villager: UserRound, construct: Hexagon,
};

export const DEFAULT_LOOK: CreatureLook = { style: 'villager', primary: '#3b5868', secondary: '#8b7b60', accent: '#e6b85c' };

export function Portrait({ look, size = 48, ring = true, dim = false, title }: { look?: CreatureLook; size?: number; ring?: boolean; dim?: boolean; title?: string }) {
  const l = look ?? DEFAULT_LOOK;
  const Icon = STYLE_ICON[l.style] ?? Shield;
  return (
    <div
      className={`portrait ${ring ? 'portrait-ring' : ''}`}
      title={title}
      style={{
        width: size, height: size, opacity: dim ? 0.4 : 1,
        background: `radial-gradient(circle at 32% 25%, ${l.primary}, #0a1118 78%)`,
        borderColor: ring ? l.accent : 'rgba(0,0,0,0)',
      }}
    >
      <div className="portrait-glow" style={{ background: `radial-gradient(circle at 50% 60%, ${l.secondary}55, transparent 68%)` }} />
      <Icon size={Math.round(size * 0.46)} color={l.accent} strokeWidth={1.7} />
      <div className="portrait-bar" style={{ background: `linear-gradient(90deg, ${l.accent}, transparent)` }} />
    </div>
  );
}
