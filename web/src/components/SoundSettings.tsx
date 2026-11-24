import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowDownLeft, ArrowUpRight, BadgeDollarSign, Banknote, Bell, BellRing, Bomb, ChevronsUp, Coins, Crosshair, Drama, Ghost, Heart, LocateFixed, Megaphone, MessageCircle, Mic, Music2, Orbit, RotateCw, Siren, Skull, Sparkles, Star, Swords, Target, Wrench, Volume2, VolumeX, Play, type LucideIcon } from 'lucide-react';
import { SOUND_LIBRARY, SOUND_SLOTS, playSound, setSoundEnabled, setSoundFor, setSoundVolume, soundEnabled, soundFor, soundVolume, subscribeSound, type SoundSlot } from '../lib/trade-sounds';
import './sound-settings.css';

const SLOT_ICON: Record<SoundSlot, LucideIcon> = { buy: ArrowDownLeft, sell: ArrowUpRight, dexPaid: BadgeDollarSign, listing: Sparkles };
/** Icon per sound file (by file name); unknown files get a note. */
const SOUND_ICON: Record<string, LucideIcon> = {
  alert: Siren, 'among-us': Ghost, 'anime-wow': Star, 'bing-bing-bing': BellRing, 'cha-ching': Coins, ding: Bell, discord: MessageCircle,
  faah: Megaphone, 'got-this-faah': Mic, gunshot: Target, jump: ChevronsUp, 'm16-burst': Crosshair, 'metal-pipe': Wrench, money: Banknote,
  punch: Swords, reload: RotateCw, rizz: Heart, 'role-reveal': Drama, shot: LocateFixed, spaceline: Orbit, 'undertaker-bell': Skull, 'vine-boom': Bomb,
};
const iconOf = (id: string) => SOUND_ICON[id.replace(/^file:/, '')] ?? Music2;
const labelOf = (id: string) => SOUND_LIBRARY.find(s => s.id === id)?.label ?? '—';

/** Shared sound picker (trade terminal speaker menu + Alerts popover): one sound per event. */
export function SoundSettings() {
  const [, force] = useState(0);
  const [slot, setSlot] = useState<SoundSlot>('buy');
  useEffect(() => subscribeSound(() => force(n => n + 1)), []);
  const on = soundEnabled(), current = soundFor(slot), volume = soundVolume();
  return <div className="sound-settings">
    <header>
      <button type="button" className="sound-power" role="switch" aria-checked={on} onClick={() => setSoundEnabled(!on)} title={on ? 'Mute sounds' : 'Unmute sounds'}>{on ? <Volume2 size={14}/> : <VolumeX size={14}/>}<span>Sound</span></button>
      <button type="button" className="sound-test" disabled={!on} onClick={() => playSound(current, slot)}><Play size={10}/>Test</button>
    </header>
    <p className="sound-section">1 · Pick an event</p>
    <div className="sound-slots" role="tablist" aria-label="Event">
      {SOUND_SLOTS.map(s => { const Icon = SLOT_ICON[s.id]; return <button key={s.id} type="button" role="tab" aria-selected={slot === s.id} className={'is-' + s.id} disabled={!on} onClick={() => setSlot(s.id)}>
        <span className="sound-slot-name"><Icon size={12} aria-hidden="true"/>{s.label}</span><small>{labelOf(soundFor(s.id))}</small>
      </button>; })}
    </div>
    <p className="sound-section">2 · Choose its sound</p>
    <div className="sound-grid" role="radiogroup" aria-label={`Sound for ${SOUND_SLOTS.find(s => s.id === slot)?.label}`}>
      {SOUND_LIBRARY.map(({ id, label }) => { const Icon = iconOf(id); return <button key={id} type="button" role="radio" aria-checked={current === id} disabled={!on}
        onClick={() => { setSoundFor(slot, id); playSound(id, slot); }}><Icon size={12} aria-hidden="true"/>{label}</button>; })}
    </div>
    <label className="sound-volume"><span data-i18n="Sound volume">Volume</span><b>{volume}%</b>
      <input type="range" min={0} max={100} step={5} value={volume} disabled={!on} aria-label="Sound volume" style={{ '--fill': `${volume}%` } as CSSProperties}
        onChange={e => setSoundVolume(Number(e.target.value))} onPointerUp={() => playSound(current, slot)}/></label>
  </div>;
}
