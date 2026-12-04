import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, MoveHorizontal } from 'lucide-react';
import cover from './art/orange-sequence/cover.webp';
import overviewUrl from './art/orange-sequence/overview.webp';

const strips = Object.entries(import.meta.glob('./art/orange-sequence/strip-*.webp', {
  eager: true, import: 'default',
})).sort(([a], [b]) => a.localeCompare(b)).map(([, url]) => url);
const lastFrame = 88;
const framesPerStrip = 8;
const tileSize = 672;

function loadImage(url) {
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  return image.decode().then(() => image);
}

function useOrangeSequence(control, canvas) {
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    const element = control.current;
    const context = canvas.current.getContext('2d');
    if (!context) { setStatus('still'); return; }
    const parent = element.parentElement;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const cached = new Map();
    const pending = new Set();
    const failed = new Set();
    let overview;
    let frame = 0;
    let direction = 1;
    let active = false;
    let gesture;
    let request = 0;
    let drawn = '';
    let warm = false;
    let disposed = false;

    function draw() {
      const index = Math.floor(frame / framesPerStrip);
      const strip = cached.get(index);
      if (!strip && !overview) return;
      // The compact sheet gives every drag a response while a full-size strip loads.
      const sample = frame === lastFrame ? Math.ceil(lastFrame / 3) : Math.round(frame / 3);
      const cell = strip ? frame % framesPerStrip : sample;
      const size = strip ? tileSize : 256;
      const columns = strip ? 4 : 8;
      const key = strip ? 'full-' + frame : 'overview-' + cell;
      if (frame === 0 && !strip) {
        element.dataset.paint = 'cover';
        drawn = '';
        return;
      }
      if (key === drawn) return;
      context.clearRect(0, 0, tileSize, tileSize);
      context.drawImage(strip || overview, cell % columns * size, Math.floor(cell / columns) * size,
        size, size, 0, 0, tileSize, tileSize);
      drawn = key;
      element.dataset.paint = 'canvas';
    }

    function loadNearby() {
      if (disposed || !warm || pending.size) return;
      const current = Math.floor(frame / framesPerStrip);
      const wanted = [current, current + direction].find(index =>
        index >= 0 && index < strips.length && !cached.has(index) && !failed.has(index));
      if (wanted === undefined) return;
      pending.add(wanted);
      loadImage(strips[wanted]).then(image => {
        if (disposed) return;
        cached.set(wanted, image);
        if (cached.size > 4) {
          const center = Math.floor(frame / framesPerStrip);
          const farthest = [...cached.keys()].sort((a, b) => Math.abs(b - center) - Math.abs(a - center))[0];
          cached.delete(farthest);
        }
        draw();
      }).catch(() => failed.add(wanted)).finally(() => {
        pending.delete(wanted);
        loadNearby();
      });
    }
    function schedule() {
      if (request) return;
      request = requestAnimationFrame(() => {
        request = 0;
        element.setAttribute('aria-valuenow', String(Math.round(frame * 100 / lastFrame)));
        parent.style.setProperty('--juice-progress', String(frame / lastFrame));
        draw();
        loadNearby();
      });
    }
    function seek(value) {
      const next = Math.max(0, Math.min(lastFrame, Math.round(value)));
      if (next !== frame) { direction = Math.sign(next - frame); frame = next; }
      warm = true;
      schedule();
    }
    function preload() { warm = true; loadNearby(); }
    function release(event) {
      if (gesture?.id !== event.pointerId) return;
      gesture = undefined;
      delete element.dataset.dragging;
    }
    element.addEventListener('pointerenter', preload, options);
    element.addEventListener('focus', preload, options);
    element.addEventListener('pointerdown', event => {
      if (!active || gesture || !event.isPrimary || event.button !== 0) return;
      element.setPointerCapture(event.pointerId);
      gesture = { id: event.pointerId, x: event.clientX, start: frame,
        distance: Math.max(168, Math.min(450, element.clientWidth * .65)) };
      element.dataset.dragging = 'true';
      preload();
    }, options);
    element.addEventListener('pointermove', event => {
      if (gesture?.id === event.pointerId) seek(gesture.start + (event.clientX - gesture.x) * lastFrame / gesture.distance);
    }, options);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(type, release, options);
    element.addEventListener('keydown', event => {
      const step = event.shiftKey ? 12 : 3;
      const values = { ArrowRight: frame + step, ArrowUp: frame + step, ArrowLeft: frame - step,
        ArrowDown: frame - step, Home: 0, End: lastFrame };
      if (!active || !(event.key in values)) return;
      event.preventDefault();
      seek(values[event.key]);
    }, options);

    loadImage(overviewUrl).then(image => {
      if (disposed) return;
      overview = image;
      active = true;
      setStatus('ready');
    }).catch(() => { if (!disposed) setStatus('still'); });
    return () => {
      disposed = true;
      controller.abort();
      cancelAnimationFrame(request);
      cached.clear();
    };
  }, [control, canvas]);
  return status;
}

export function Home({ go }) {
  const interactive = useRef(null);
  const drawing = useRef(null);
  const orange = useOrangeSequence(interactive, drawing);
  function moveLight(event) {
    if (event.pointerType === 'touch') return;
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - left) / width - 0.5;
    const y = (event.clientY - top) / height - 0.5;
    event.currentTarget.style.setProperty('--light-x', `${x * 29}px`);
    event.currentTarget.style.setProperty('--light-y', `${y * 12}px`);
  }
  const ready = orange === 'ready';
  return <main className="home">
    <section className="hero" onPointerMove={moveLight}>
      <div className="hero-studio" aria-hidden="true" />
      <div className="hero-copy">
        <h1><span>冰箱里有什么？</span><span>下一餐就做什么。</span></h1>
        <button className="button hero-button" onClick={() => go('intake')}>拍照入库<ArrowUpRight size={24} aria-hidden="true" /></button>
      </div>
      <div className="hero-orange">
        <div className="orange-control" ref={interactive} data-orange={orange}
          tabIndex={ready ? 0 : undefined} role={ready ? 'slider' : undefined}
          aria-label={ready ? '血橙旋转与果汁飞溅进度' : undefined} aria-describedby={ready ? 'orange-keys' : undefined}
          aria-valuemin={ready ? 0 : undefined} aria-valuemax={ready ? 100 : undefined} aria-valuenow={ready ? 0 : undefined}>
          <span className="orange-shadow" aria-hidden="true" />
          <img className="orange-poster" src={cover} alt={ready ? '' : '表面带水珠的整颗血橙'} fetchPriority="high" draggable="false" />
          <canvas className="orange-canvas" ref={drawing} width={tileSize} height={tileSize} aria-hidden="true" />
        </div>
        {ready && <div className="orange-hint"><MoveHorizontal size={21} strokeWidth={1.5} aria-hidden="true" /><span>左右拖动血橙</span><i className="orange-progress" aria-hidden="true" /></div>}
        <p id="orange-keys" className="sr-only">向右拖动观看旋转和飞溅，向左拖动倒放。也可使用方向键，Home 回到开头，End 到达末尾。</p>
      </div>
    </section>
  </main>;
}
