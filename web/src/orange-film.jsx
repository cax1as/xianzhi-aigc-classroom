import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { MoveHorizontal } from 'lucide-react';
import cover from './art/orange-splash.webp';
import orange from './art/orange-poster.webp';
import './orange-film.css';

gsap.registerPlugin(useGSAP, ScrollTrigger);

const chapters = [
  { label: '果皮', caption: '侧光扫过果皮，水珠逐渐浮起。', seek: 0 },
  { label: '剖开', caption: '血橙向两侧展开，露出深红的果肉。', seek: 0.47 },
  { label: '飞溅', caption: '果瓣分离，果汁从切面周围卷开。', seek: 1 },
];

export function OrangeFilm() {
  const section = useRef(null);
  const stage = useRef(null);
  const slider = useRef(null);
  const player = useRef(null);
  const trigger = useRef(null);
  const keyframe = useRef(null);
  const position = useRef(0);
  const selected = useRef(0);
  const gesture = useRef(null);
  const [chapter, setChapter] = useState(0);
  const [status, setStatus] = useState('loading');

  function update(value) {
    const t = Math.min(1, Math.max(0, value));
    position.current = t;
    const blend = keyframe.current?.naturalWidth ? Math.min(1, Math.max(0, (t - 0.83) / 0.17)) : 0;
    const opacity = blend * blend * (3 - 2 * blend);
    section.current?.style.setProperty('--film-keyframe-opacity', opacity);
    if (opacity < 1) player.current?.seek(t);
    const index = t >= 0.69 ? 2 : t >= 0.26 ? 1 : 0;
    if (slider.current) {
      slider.current.value = Math.round(t * 1000);
      slider.current.setAttribute('aria-valuetext', `${chapters[index].label} ${Math.round(t * 100)}%`);
    }
    if (index !== selected.current) {
      selected.current = index;
      setChapter(index);
    }
  }

  useEffect(() => {
    if (!window.WebGL2RenderingContext) {
      setStatus('still');
      return undefined;
    }
    const abort = new AbortController();
    async function start() {
      try {
        const { mountOrangeFilm } = await import('./orange-film-scene.js');
        if (abort.signal.aborted) return;
        const current = await mountOrangeFilm(stage.current, abort.signal, () => {
          player.current?.dispose();
          player.current = null;
          if (!abort.signal.aborted) setStatus('still');
        });
        if (abort.signal.aborted) { current.dispose(); return; }
        player.current = current;
        current.seek(position.current);
        setStatus('ready');
      } catch {
        if (!abort.signal.aborted) setStatus('still');
      }
    }
    const nearby = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      nearby.disconnect();
      start();
    }, { rootMargin: '280px' });
    nearby.observe(section.current);
    return () => {
      abort.abort();
      nearby.disconnect();
      player.current?.dispose();
      player.current = null;
    };
  }, []);

  useGSAP(() => {
    if (status !== 'ready') return undefined;
    const media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      trigger.current = ScrollTrigger.create({
        trigger: section.current, start: 'top top', end: 'bottom bottom',
        onUpdate: control => update(control.progress),
        onRefresh: control => update(control.progress),
      });
      update(trigger.current.progress);
      return () => { trigger.current = null; };
    });
    return () => media.revert();
  }, { scope: section, dependencies: [status], revertOnUpdate: true });

  function seek(value) {
    update(value);
    const control = trigger.current;
    if (control) control.scroll(control.start + position.current * (control.end - control.start));
  }

  function grab(event) {
    if (status !== 'ready' || event.button !== 0 || gesture.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { id: event.pointerId, x: event.clientX, position: position.current };
    event.currentTarget.dataset.dragging = 'true';
  }

  function drag(event) {
    const active = gesture.current;
    if (active?.id !== event.pointerId) return;
    seek(active.position + (event.clientX - active.x) / Math.max(250, event.currentTarget.clientWidth * 0.67));
  }

  function release(event) {
    if (gesture.current?.id !== event.pointerId) return;
    gesture.current = null;
    delete event.currentTarget.dataset.dragging;
  }

  return <section ref={section} id="orange-film" className="orange-film" data-film={status} aria-labelledby="orange-film-title">
    <div className="film-frame">
      <div className="film-art" onPointerDown={grab} onPointerMove={drag}
        onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
        {status !== 'still' && <img className="film-loading-orange" src={orange} alt="" loading="lazy" />}
        <div className="film-canvas" ref={stage} aria-hidden="true" />
      </div>
      {status !== 'loading' && <img className="film-keyframe" ref={keyframe} src={cover}
        alt={status === 'still' ? '血橙切面、果肉和悬浮的果汁飞沫' : ''} decoding="async"
        onLoad={() => update(position.current)} />}
      <div className="film-copy">
        <h2 id="orange-film-title">剖开一颗血橙</h2>
        {status === 'ready' && <p>{chapters[chapter].caption}</p>}
      </div>
      {status === 'ready' && <div className="film-controls">
        <label className="film-instructions" htmlFor="orange-film-progress"><MoveHorizontal size={17} aria-hidden="true" />
          <span>拖动画面<span className="film-scroll-hint">或滚动页面</span></span>
        </label>
        <input id="orange-film-progress" aria-label="血橙镜头进度" type="range" min="0" max="1000" defaultValue="0" ref={slider}
          onInput={event => seek(Number(event.currentTarget.value) / 1000)} />
        <div className="film-chapters">
          {chapters.map(({ label, seek: marker }, i) => <button key={label} type="button" aria-pressed={i === chapter} onClick={() => seek(marker)}>{label}</button>)}
        </div>
      </div>}
    </div>
  </section>;
}
