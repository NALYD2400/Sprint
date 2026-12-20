import React, { useState } from 'react';
import SprintBot from '../components/ui/SprintBot.jsx';
import SprintBotSvg from '../components/ui/SprintBotSvg.jsx';
import refLogo from '../../assets/branding/sprint-mascot-transparent.webp';

const STATES = ['idle', 'search', 'working', 'error'];
const COLORS = ['sprint', 'blue', 'violet', 'coral', 'amber'];
const SHAPES = ['sprint', 'sphere', 'cube'];
const POSES = ['threeQuarter', 'front', 'orbit'];

export default function BotPreview() {
  const [state, setState] = useState('idle');
  const [color, setColor] = useState('sprint');
  const [shape, setShape] = useState('sprint');
  const [pose, setPose] = useState('threeQuarter');
  const [glow, setGlow] = useState(false);
  const [showMouth, setShowMouth] = useState(false);
  const [lightBg, setLightBg] = useState(false);
  const [spinTrigger, setSpinTrigger] = useState(0);
  const [manualYaw, setManualYaw] = useState(null);

  const chip = (active) =>
    `px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
      active
        ? lightBg
          ? 'bg-[#2ee0cc]/20 border-[#0d9488] text-[#0f766e]'
          : 'bg-[#2ee0cc]/15 border-[#2ee0cc]/60 text-[#8af7e8]'
        : lightBg
          ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
          : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.07]'
    }`;

  return (
    <div
      className="min-h-screen w-full p-6 md:p-8"
      style={{
        background: lightBg ? '#f6f8fa' : '#070a0c',
        color: lightBg ? '#0f172a' : '#f4f7f6',
      }}
    >
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              SprintBot 3D <span className="text-[#2ee0cc]">WebGL2 SDF</span>
            </h1>
            <p className="text-xs opacity-65 mt-1">
              Rendu 3D temps réel sur fond transparent, zéro dépendance externe. Clique sur la mascotte pour le spin 360°.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLightBg((v) => !v)}
            className={
              lightBg
                ? 'px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 bg-white text-slate-800 cursor-pointer'
                : 'px-3 py-1.5 rounded-lg text-xs font-medium border border-white/15 bg-white/10 text-zinc-100 cursor-pointer'
            }
          >
            {lightBg ? 'Fond sombre' : 'Fond clair'}
          </button>
        </header>

        {/* Scène principale : Comparaison triple (SVG Vectoriel 2.5D / WebGL2 3D / PNG officiel) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div
            className="rounded-2xl border flex flex-col items-center justify-center relative min-h-[290px] p-4"
            style={{
              borderColor: lightBg ? 'rgba(13,148,136,0.35)' : 'rgba(46,224,204,0.32)',
              background: lightBg
                ? '#ffffff'
                : 'radial-gradient(circle at 50% 45%, rgba(46,224,204,0.06), rgba(7,10,12,0) 64%), #0c1114',
            }}
          >
            <span className="absolute top-3 left-3 text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#2ee0cc]/15 text-[#2ee0cc]">
              Recommandé
            </span>
            <SprintBotSvg
              state={state}
              color={color}
              glow={glow}
              spinTrigger={spinTrigger}
              size={220}
            />
            <span className="text-[11px] opacity-70 mt-1 text-center">
              Vectoriel SVG 2.5D · 5.4 Ko gzip · 0 % GPU
            </span>
          </div>

          <div
            className="rounded-2xl border flex flex-col items-center justify-center relative min-h-[290px] p-4"
            style={{
              borderColor: lightBg ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)',
              background: lightBg
                ? '#ffffff'
                : 'radial-gradient(circle at 50% 45%, rgba(46,224,204,0.04), rgba(7,10,12,0) 62%), #0c1114',
            }}
          >
            <SprintBot
              state={state}
              color={color}
              shape={shape}
              pose={pose}
              glow={glow}
              showMouth={showMouth}
              spinTrigger={spinTrigger}
              yawOffset={manualYaw}
              size={230}
            />
            <span className="text-[11px] opacity-60 mt-1 text-center">
              WebGL2 3D · ~10.8 Ko gzip · 360° libre
            </span>
          </div>

          <div
            className="rounded-2xl border flex flex-col items-center justify-center p-4 gap-3 min-h-[290px]"
            style={{
              borderColor: lightBg ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)',
              background: lightBg ? '#ffffff' : '#0c1114',
            }}
          >
            <img
              src={refLogo}
              alt="Logo Sprint référence"
              className="w-52 h-36 object-contain select-none"
              draggable="false"
            />
            <span className="text-[11px] opacity-60 text-center">
              Référence officielle (PNG 2D statique)
            </span>
          </div>
        </div>

        {/* Test netteté vectorielle SVG aux vraies tailles UI */}
        <div
          className="rounded-xl border px-4 py-3 flex flex-wrap items-center gap-6"
          style={{
            borderColor: lightBg ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)',
            background: lightBg ? '#ffffff' : '#0c1114',
          }}
        >
          <span className="text-[11px] uppercase tracking-wider opacity-60">
            Netteté SVG à taille réelle
          </span>
          {[28, 40, 56, 84].map((sz) => (
            <div key={sz} className="flex items-center gap-2">
              <SprintBotSvg state={state} color={color} glow={glow} spinTrigger={spinTrigger} size={sz} />
              <span className="text-[10px] font-mono opacity-55">{sz}px</span>
            </div>
          ))}
        </div>

        {/* Contrôles */}
        <div
          className="rounded-2xl border p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
          style={{
            borderColor: lightBg ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)',
            background: lightBg ? '#ffffff' : '#0e1316',
          }}
        >
          <div className="space-y-2">
            <div className="text-[11px] uppercase tracking-wider opacity-60">État</div>
            <div className="flex flex-wrap gap-1.5">
              {STATES.map((s) => (
                <button key={s} type="button" onClick={() => setState(s)} className={chip(state === s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] uppercase tracking-wider opacity-60">Couleur</div>
            <div className="flex flex-wrap gap-1.5">
              {COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setColor(c)} className={chip(color === c)}>
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] uppercase tracking-wider opacity-60">Forme</div>
            <div className="flex flex-wrap gap-1.5">
              {SHAPES.map((s) => (
                <button key={s} type="button" onClick={() => setShape(s)} className={chip(shape === s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] uppercase tracking-wider opacity-60">Actions</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSpinTrigger((n) => n + 1)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#2ee0cc] text-[#04221f] cursor-pointer"
              >
                Spin 360°
              </button>
              <button type="button" onClick={() => setGlow((v) => !v)} className={chip(glow)}>
                Glow {glow ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => setShowMouth((v) => !v)}
                className={chip(showMouth)}
              >
                Sourire {showMouth ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <div className="space-y-2 md:col-span-2 lg:col-span-4 pt-2 border-t border-white/10 flex flex-wrap items-center gap-3">
            <span className="text-[11px] uppercase tracking-wider opacity-60">Caméra</span>
            {POSES.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setManualYaw(null);
                  setPose(p);
                }}
                className={chip(manualYaw === null && pose === p)}
              >
                {p}
              </button>
            ))}
            <label className="flex items-center gap-2 text-xs opacity-80 ml-auto">
              <span>Angle manuel</span>
              <input
                type="range"
                min={-3.14}
                max={3.14}
                step={0.01}
                value={manualYaw ?? -0.82}
                onChange={(e) => setManualYaw(parseFloat(e.target.value))}
              />
              <span className="font-mono w-12 text-right">
                {Math.round(((manualYaw ?? -0.82) * 180) / Math.PI)}°
              </span>
            </label>
          </div>
        </div>

        {/* Galerie multi-angles de la mascotte Sprint */}
        <div className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider opacity-60">
            Angles de la mascotte Sprint (face, 3/4, profil, arrière)
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Face (0°)', yaw: 0.0 },
              { label: '3/4 logo (-47°)', yaw: -0.82 },
              { label: 'Profil (-90°)', yaw: -1.57 },
              { label: '3/4 dos (-135°)', yaw: -2.35 },
            ].map((v) => (
              <div
                key={v.label}
                className="rounded-xl border p-2 flex flex-col items-center"
                style={{
                  borderColor: lightBg ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)',
                  background: lightBg ? '#ffffff' : '#0c1114',
                }}
              >
                <SprintBot
                  shape="sprint"
                  color="sprint"
                  state="idle"
                  yawOffset={v.yaw}
                  followCursor={false}
                  size={150}
                />
                <span className="text-[11px] opacity-65 pb-1">{v.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Galerie variantes couleurs / formes (style Bot Inok) */}
        <div className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider opacity-60">
            Variantes formes & couleurs (style Bot Inok)
          </div>
          <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
            {[
              { shape: 'sprint', color: 'sprint', label: 'Sprint Menthe' },
              { shape: 'sprint', color: 'violet', label: 'Sprint Violet' },
              { shape: 'sprint', color: 'coral', label: 'Sprint Corail' },
              { shape: 'sphere', color: 'blue', label: 'Sphère Bleue' },
              { shape: 'cube', color: 'violet', label: 'Cube Violet' },
              { shape: 'cube', color: 'coral', label: 'Cube Corail' },
            ].map((v) => (
              <div
                key={v.label}
                className="rounded-xl border p-2 flex flex-col items-center"
                style={{
                  borderColor: lightBg ? 'rgba(15,23,42,0.1)' : 'rgba(255,255,255,0.08)',
                  background: lightBg ? '#ffffff' : '#0c1114',
                }}
              >
                <SprintBot
                  shape={v.shape}
                  color={v.color}
                  state="idle"
                  yawOffset={v.shape === 'sprint' ? -0.92 : -0.42}
                  followCursor={false}
                  size={112}
                />
                <span className="text-[10px] opacity-65 pb-1">{v.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
