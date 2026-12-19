'use client';

import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { covers } from './covers';

const app = process.env.NEXT_PUBLIC_WEB_APP_URL?.replace(/\/$/, '');
const ios = process.env.NEXT_PUBLIC_IOS_URL;
const android = process.env.NEXT_PUBLIC_ANDROID_URL;

// The sample round. `art` indexes covers.ts; `answer` is the hidden order.
const songs = [
  ['Pink + White', 'Frank Ocean', 2],
  ['Let Down', 'Radiohead', 1],
  ['Instant Crush', 'Daft Punk', 10],
  ['Let It Happen', 'Tame Impala', 9],
  ['Team', 'Lorde', 11],
] as const;
const answer = [3, 0, 4, 1, 2];
const questions = [
  ['What is Riffs?', 'A social app for music fans. Rank songs, rate albums, swap recommendations and talk about music with friends.'],
  ['How do I make my own challenge?', 'In Create, choose Rank your top 5. Put five songs, albums or artists in order, publish the public ranking and share the challenge link.'],
  ['Do my friends need an account?', 'Anyone with a public challenge link can play in a browser. Sign in to publish a ranking, follow people or have your Daily Duel vote counted.'],
  ['Can I bring a playlist?', 'Paste a public Spotify, Apple Music or Deezer playlist link. If the service limits access, paste the track list instead. Review matches before saving.'],
  ['Can I bring my ratings?', 'In Create, choose Import ratings. Paste spreadsheet rows with titles, ratings and optional reviews. Check the matches before you import. Your reviews start private and Riffs converts scores into its own ranking system.'],
  ['What else can I rank?', 'Compare films, TV shows, games, podcasts and books. Mix them into a single ranking, or keep your scores separate by category.'],
  ['Where do I listen?', 'Use your usual music app. Riffs lets you share picks and keep a listening diary. It doesn’t automatically track what you play.'],
];

const v = (vars: Record<string, string | number>) => vars as CSSProperties;

function Arrow({ dir = 'ne' }: { dir?: 'ne' | 'down' | 'up' | 'right' }) {
  const d = { ne: 'M7 17L17 7M9 7h8v8', down: 'M12 5v14M6 13l6 6 6-6', up: 'M12 19V5M6 11l6-6 6 6', right: 'M5 12h14M13 6l6 6-6 6' }[dir];
  return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

function Logo() {
  // The record in the mark is its own layer, so it can turn while the R stays put.
  return <a className="logo" href="#home" aria-label="Riffs home"><span className="mark"><img src="/riffs-mark-white.png" alt="" width="32" height="32" /><span className="disc-turn"><img src="/riffs-disc.png" alt="" width="242" height="242" /></span></span><img src="/riffs-wordmark.png" alt="" width="50" height="23" /></a>;
}

/** Turns the record in the logo as the page scrolls, like a record playing under the page. */
function useLogoSpin() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const root = document.documentElement;
    let raf = 0;
    const set = () => { raf = 0; root.style.setProperty('--spin', (scrollY * .35).toFixed(1) + 'deg'); };
    const on = () => { if (!raf) raf = requestAnimationFrame(set); };
    set();
    addEventListener('scroll', on, { passive: true });
    return () => { removeEventListener('scroll', on); cancelAnimationFrame(raf); };
  }, []);
}

/** Reveals content once as it scrolls into view. Without JS everything is simply visible. */
function useReveal() {
  useEffect(() => {
    const io = new IntersectionObserver(entries => entries.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('[data-reveal]').forEach(el => io.observe(el));
    return () => io.disconnect();
  }, []);
}

/* ---------- Product shots: rebuilt from the app's own theme (src/ui/theme.ts) and Ionicons ---------- */

const ion = { home: 0xf382, search: 0xf563, chats: 0xf218, person: 0xf4aa, add: 0xf103, flash: 0xf316, time: 0xf5de, headset: 0xf368, bulb: 0xf1c1, back: 0xf229, forward: 0xf133, check: 0xf21d, bookmark: 0xf1a8, bookmarkO: 0xf1a9, people: 0xf4a3, radio: 0xf506, trophy: 0xf602, chevron: 0xf23b, heart: 0xf36a } as const;
function I({ n }: { n: keyof typeof ion }) {
  return <i className="ion" aria-hidden="true">{String.fromCodePoint(ion[n])}</i>;
}

function Phone({ children, className = '', tab = 0 }: { children: ReactNode; className?: string; tab?: number }) {
  const full = className.includes('full');
  return <div className={'phone ' + className}><div className="screen"><div className="sbar"><span>9:41</span><i /></div>
    <div className="page">{children}</div>
    {!full && <div className="tabs"><div className="capsule">{(['home', 'search', 'chats', 'person'] as const).map((n, i) => <span key={n} className={i === tab ? 'on' : ''}><I n={n} /></span>)}</div><span className="plus"><I n="add" /></span></div>}
  </div></div>;
}

function Head({ title }: { title: string }) {
  return <><span className="back"><I n="back" /></span><h4 className="lt">{title}</h4></>;
}

function Duel() {
  return <>
    <div className="apphead"><img src="/riffs-mark-white.png" alt="" /><img src="/riffs-wordmark.png" alt="" /><span className="avatar">A</span></div>
    <div className="card duel-card">
      <div className="ov"><span><I n="flash" /> Daily Duel</span><span className="muted"><I n="time" /> 08:45:43</span></div>
      <h5>Which album wins?</h5>
      <div className="duel">{[[14, 'channel ORANGE', 'Frank Ocean', 62], [20, 'The Slow Rush', 'Tame Impala', 38]].map(([c, t, a, p], i) =>
        <div key={t} className={i ? '' : 'won'}><img src={covers[c as number]} alt="" /><b>{t}</b><small>{a}</small><span>{i ? p + '%' : <><I n="check" /> {p}%</>}</span></div>)}
      </div>
    </div>
    <div className="pair"><div className="card mini"><I n="headset" /><b>Daily Drop</b><small>Get your picks</small></div><div className="card mini"><I n="bulb" /><b>Trivia</b><small>Guess 5 artists</small></div></div>
    <div className="seg"><span className="on">For you</span><span>Following</span><span>Trending</span></div>
  </>;
}

function Drop() {
  const tracks = [[15, 'LOVE.', 'Kendrick Lamar', 'Because you saved luther'], [17, 'Excuses', 'AP Dhillon', 'Trending near you'], [26, 'Jo Tum Mere Ho', 'Anuv Jain', 'Wildcard']] as const;
  return <>
    <Head title="Daily Drop" />
    <p className="sub">Three tracks for today. Save the ones you like.</p>
    {tracks.map(([c, t, a, why], i) => <div className="card track" key={t}><img src={covers[c]} alt="" /><span><small className="why">{why}</small><b>{t}</b><small>{a}</small></span><span className={'save' + (i ? '' : ' on')}><I n={i ? 'bookmarkO' : 'bookmark'} /></span></div>)}
  </>;
}

function Pulse() {
  const rooms = [[4, 'Sabrina Carpenter', 128], [15, 'Kendrick Lamar', 74], [7, 'Anuv Jain', 51], [12, 'Charli xcx', 33]] as const;
  return <>
    <Head title="Pulse" />
    <div className="seg"><span className="on">Rooms</span><span>Now playing</span><span>News</span></div>
    <div className="card rlist">{rooms.map(([c, n, k]) => <div className="li" key={n}><img className="round" src={covers[c]} alt="" /><span><b>{n}</b><small><i className="live" />{k} in the room</small></span><I n="chevron" /></div>)}</div>
  </>;
}

function Twins() {
  return <>
    <Head title="Taste twins" />
    <div className="card twin">
      <div className="pair-av"><span className="avatar">A</span><span className="avatar b">M</span></div>
      <p className="big"><b>87</b>%</p>
      <p className="muted cmuted">You and Maya agree on most things.</p>
    </div>
    <p className="ovl">You both rate highly</p>
    <div className="covers">{[4, 6, 20].map(c => <img key={c} src={covers[c]} alt="" />)}</div>
    <p className="ovl">You disagree on</p>
    <div className="covers">{[23].map(c => <img key={c} src={covers[c]} alt="" />)}</div>
  </>;
}

function Club() {
  return <>
    <Head title="Listening club" />
    <div className="card club">
      <img src={covers[29]} alt="" />
      <p className="ov"><span><I n="people" /> Week 3 · Album of the week</span></p>
      <h5>Melodrama</h5><small className="muted">Lorde · 2017</small>
      <div className="stats"><span><b>8.4</b>Club score</span><span><b>6</b>Listening</span><span><b>Green Light</b>Top track</span></div>
    </div>
    <div className="cta">Rate it</div>
  </>;
}

function Trivia() {
  return <>
    <Head title="Daily trivia" />
    <div className="prog">{[0, 1, 2, 3, 4].map(i => <i key={i} className={i ? '' : 'on'} />)}</div>
    <div className="card q"><small className="acc">Song 1 of 5</small><h5>Who performs “Espresso”?</h5></div>
    <div className="opts">{['Olivia Rodrigo', 'Sabrina Carpenter', 'Chappell Roan', 'Tate McRae'].map((o, i) => <span key={o} className={i === 1 ? 'on' : ''}>{o}<i>{i === 1 && <I n="check" />}</i></span>)}</div>
    <div className="cta">Next song <I n="forward" /></div>
  </>;
}

function Video() {
  return <div className="video" style={{ backgroundImage: `url(${covers[14]})` }}>
    <span className="rec">REC 0:12</span>
    <div className="card-mini"><img src={covers[14]} alt="" /><span><b>channel ORANGE</b><small>Frank Ocean · Album</small></span><b className="score">9.6</b></div>
    <p>“Thinkin Bout You still wrecks me.”</p>
    <small className="on-riffs">on Riffs</small>
  </div>;
}

/* ---------- Sections ---------- */

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const links = [['#how', 'How it works'], ['#features', 'Features'], ['#play', 'Play'], ['#faq', 'FAQ']];
  return <header className={'nav' + (scrolled || open ? ' solid' : '')}>
    <div className="wrap nav-in">
      <Logo />
      <nav aria-label="Main">{links.map(([href, label]) => <a key={href} href={href}>{label}</a>)}</nav>
      <div className="nav-end">
        <a className="btn light small" href={app || ios || android || '#play'}>{app ? 'Open Riffs' : ios || android ? 'Get Riffs' : 'Play now'}</a>
        <button className="menu" aria-expanded={open} aria-controls="mobile-menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}><span /><span /></button>
      </div>
    </div>
    <div id="mobile-menu" className="sheet" hidden={!open}>
      {links.map(([href, label]) => <a key={href} href={href} onClick={() => setOpen(false)}>{label}</a>)}
    </div>
  </header>;
}

function Hero() {
  const [active, setActive] = useState(0);
  const last = useRef(0);
  const [prev, setPrev] = useState(0);
  useEffect(() => { setPrev(last.current); last.current = active; }, [active]);
  const art = (i: number) => covers[flow[i][0]];
  return <section className="hero">
    {/* The hero takes its colour from whichever record is in front, like a now-playing screen. */}
    <div className="ambient" aria-hidden="true"><img src={art(prev)} alt="" /><img key={active} className="in" src={art(active)} alt="" /></div>
    <div className="wrap hero-in">
      {app && <a className="pill enter" href={app}><b>New</b><span>Daily Duel: two albums, one pick, every day</span><Arrow dir="right" /></a>}
      <h1 className="enter" style={v({ '--d': '.06s' })}>How well do your friends know your <span className="inline-cover" aria-hidden="true"><img key={active} src={art(active)} alt="" /></span> <span className="accent">music?</span></h1>
      <p className="lead enter" style={v({ '--d': '.14s' })}>Rank five songs, send a link and see who can guess your order. No account needed to play.</p>
      <div className="ctas enter" style={v({ '--d': '.2s' })}>
        <a className="btn light" href="#play">Play a round</a>
        <a className="btn ghost" href={app || '#features'}>{app ? 'Open Riffs' : 'See the features'} <Arrow dir="right" /></a>
      </div>
    </div>
    <CoverFlow active={active} setActive={setActive} />
  </section>;
}

/* ---------- Cover Flow: the hero's centrepiece ---------- */

const flow = [
  [23, 'Espresso', 'Sabrina Carpenter'], [15, 'LOVE.', 'Kendrick Lamar'], [20, 'Borderline', 'Tame Impala'],
  [12, 'Apple', 'Charli xcx'], [14, 'Thinkin Bout You', 'Frank Ocean'], [6, 'With You', 'AP Dhillon'],
  [29, 'Green Light', 'Lorde'], [4, 'When Did You Get Hot?', 'Sabrina Carpenter'], [7, 'Arz Kiya Hai', 'Anuv Jain'],
  [17, 'Excuses', 'AP Dhillon'], [26, 'Jo Tum Mere Ho', 'Anuv Jain'],
] as const;

function CoverFlow({ active, setActive }: { active: number; setActive: Dispatch<SetStateAction<number>> }) {
  const n = flow.length;
  const [hold, setHold] = useState(false);
  const resume = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dragged = useRef(false);
  const go = (i: number) => setActive(((i % n) + n) % n);
  // Advance on its own until someone touches it; pick up again a few seconds after they let go.
  useEffect(() => {
    if (hold || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setTimeout(() => setActive(a => (a + 1) % n), 3400);
    return () => clearTimeout(t);
  }, [active, hold, n, setActive]);
  const pause = () => { clearTimeout(resume.current); setHold(true); };
  const later = () => { clearTimeout(resume.current); resume.current = setTimeout(() => setHold(false), 5000); };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button) return;
    pause();
    const x0 = e.clientX, from = active, step = Math.max(70, e.currentTarget.clientWidth / 9);
    dragged.current = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0;
      if (Math.abs(dx) > 6) dragged.current = true;
      go(from - Math.round(dx / step));
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); later(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  const [, title, artist] = flow[active];
  return <div className="flow enter" style={v({ '--d': '.24s' })} role="group" aria-roledescription="carousel" aria-label="Songs people rank on Riffs" tabIndex={0}
    onPointerDown={onPointerDown} onMouseEnter={pause} onMouseLeave={later} onFocus={pause} onBlur={later}
    onKeyDown={e => { if (e.key === 'ArrowRight') go(active + 1); if (e.key === 'ArrowLeft') go(active - 1); }}>
    <div className="flow-track">
      {flow.map(([c, t, a], i) => {
        let d = i - active;
        if (d > n / 2) d -= n;
        if (d < -n / 2) d += n;
        const ad = Math.abs(d);
        return <button key={t} type="button" tabIndex={-1} aria-label={`${t} by ${a}`} aria-hidden={ad > 4}
          className={'flow-item' + (d ? '' : ' on') + (ad > 4 ? ' far' : '')} style={v({ '--s': Math.sign(d), '--a': ad })}
          onClick={() => { if (!dragged.current) { pause(); go(i); later(); } }}>
          <img src={covers[c]} alt="" width="600" height="600" draggable={false} loading={ad > 2 ? 'lazy' : undefined} />
        </button>;
      })}
    </div>
    <p className="flow-cap" aria-live="polite"><span key={active}><b>{title}</b> {artist}</span></p>
  </div>;
}

/* ---------- How it works, told as you scroll ---------- */

const steps = [
  ['Rank your five', 'Pick songs, albums or artists and put them in order until it feels right.'],
  ['Send the link', 'Share your challenge anywhere. Friends play straight from the link in a browser.'],
  ['See who knows you', 'Every guess is scored. Find out who really listens, and who just nods along.'],
];
const storySongs = [[3, 'luther', 'Kendrick Lamar'], [5, 'WILDFLOWER', 'Billie Eilish'], [16, 'Bed Chem', 'Sabrina Carpenter'], [25, 'Thodi Si Daaru', 'AP Dhillon'], [21, 'Boom Clap', 'Charli xcx']] as const;
const replies = [['Maya', 'M', '5/5. Too easy.'], ['Jon', 'J', '4/5. Swapped 3 and 4, my bad'], ['Sam', 'S', '2/5?? Bed Chem at 3 is crazy']] as const;
// Where each cover starts, as a fraction of the stage from its centre, plus a tilt.
const scatter = [[-.38, -.3, -14], [.36, -.36, 11], [-.44, .12, 8], [.42, .08, -10], [-.06, .42, 6]];

function Story() {
  const root = useRef<HTMLElement>(null);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const el = root.current!;
    const stage = el.querySelector<HTMLElement>('.story-stage')!;
    const flyers = [...el.querySelectorAll<HTMLElement>('.fly')];
    const slots = [...el.querySelectorAll<HTMLElement>('.slot')];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ramp = (p: number, a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
    const ease = (t: number) => 1 - (1 - t) ** 3;
    let to: { x: number; y: number; w: number }[] = [], from: { x: number; y: number; r: number }[] = [];
    let raf = 0, last = -1;
    const measure = () => {
      // Layout offsets, not screen rects, so the card's own scroll-driven transform doesn't skew them.
      const card = stage.querySelector<HTMLElement>('.rank-card')!;
      to = slots.map(sl => ({ x: sl.offsetLeft, y: sl.offsetTop, w: sl.offsetWidth }));
      from = scatter.map(([fx, fy, r]) => ({ x: stage.clientWidth * (.5 + fx) - card.offsetLeft, y: stage.clientHeight * (.5 + fy) - card.offsetTop, r }));
      flyers.forEach((f, i) => { f.style.width = to[i].w + 'px'; });
      last = -1;
    };
    const frame = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const p = reduce ? 1 : ramp(-r.top, 0, r.height - innerHeight);
      if (p === last) return;
      last = p;
      const t1 = ramp(p, .03, .36);
      flyers.forEach((f, i) => {
        const k = ease(ramp(t1, i * .1, i * .1 + .6)), T = to[i], S = from[i], big = 2.6;
        const x0 = S.x - T.w * big / 2, y0 = S.y - T.w * big / 2;
        f.style.transform = `translate(${x0 + (T.x - x0) * k}px,${y0 + (T.y - y0) * k}px) rotate(${S.r * (1 - k)}deg) scale(${big + (1 - big) * k})`;
      });
      el.style.setProperty('--t1', String(t1));
      el.style.setProperty('--t2', String(ease(ramp(p, .42, .58))));
      el.style.setProperty('--t3', String(ease(ramp(p, .68, .9))));
      setStep(p < .4 ? 0 : p < .66 ? 1 : 2);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const onResize = () => { measure(); onScroll(); };
    measure(); frame();
    document.fonts?.ready.then(onResize);
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onResize);
    return () => { removeEventListener('scroll', onScroll); removeEventListener('resize', onResize); cancelAnimationFrame(raf); };
  }, []);
  return <section id="how" className="story" ref={root}>
    <div className="story-pin">
      <div className="wrap story-grid">
        <div className="story-text">
          <p className="label">How it works</p>
          <h2>A ranking is an opinion. A challenge proves it.</h2>
          <ol className="story-steps">{steps.map(([t, p], i) => <li key={t} className={i === step ? 'on' : ''}><span className="n">0{i + 1}</span><div><h3>{t}</h3><p>{p}</p></div></li>)}</ol>
        </div>
        <div className="story-stage" aria-hidden="true">
          <div className="rank-card">
            <div className="rc-head"><b>My top 5 songs</b><span>Ranked by you</span></div>
            <ol>{storySongs.map(([c, t, a], i) => <li key={t} className="rc-row" style={v({ '--i': i })}><em>{i + 1}</em><span className="slot"><img src={covers[c]} alt="" width="56" height="56" /></span><span className="rc-txt"><b>{t}</b><small>{a}</small></span></li>)}</ol>
            {storySongs.map(([c], i) => <img key={i} className="fly" src={covers[c]} alt="" width="120" height="120" />)}
          </div>
          <div className="thread">
            <div className="msg me"><p>Think you know my taste? Guess my top 5.</p>
              <div className="preview"><div className="pv-covers">{storySongs.map(([c]) => <img key={c} src={covers[c]} alt="" width="40" height="40" />)}</div><b>Guess my top 5</b><small>Play on Riffs</small></div>
            </div>
            {replies.map(([n, f, m], i) => <div className="msg them" key={n} style={v({ '--i': i })}><span className="face">{f}</span><p><small>{n}</small>{m}</p></div>)}
          </div>
        </div>
      </div>
    </div>
  </section>;
}

/* ---------- A record you can spin ---------- */

// The crate the closing record comes out of.
const crate = [[22, 'Not Like Us', 'Kendrick Lamar'], [24, 'bad guy', 'Billie Eilish'], [28, 'Veridis Quo', 'Daft Punk'], [18, 'Husn', 'Anuv Jain'], [13, 'Fake Plastic Trees', 'Radiohead'], [0, 'party 4 u', 'Charli xcx']] as const;

function Record() {
  const box = useRef<HTMLDivElement>(null);
  const disc = useRef<HTMLDivElement>(null);
  const [touched, setTouched] = useState(false);
  const [now, setNow] = useState(0);
  const [tucked, setTucked] = useState(false);
  const busy = useRef(false);
  const lastTouch = useRef(0);
  // Slide the record back into its sleeve, swap sleeves, slide the next one out.
  const play = (next: number) => {
    if (busy.current || next === now) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setNow(next); return; }
    busy.current = true;
    setTucked(true);
    setTimeout(() => setNow(next), 620);
    setTimeout(() => { setTucked(false); busy.current = false; }, 760);
  };
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setTimeout(() => { if (Date.now() - lastTouch.current > 3000 && !document.hidden) play((now + 1) % crate.length); }, 3800);
    return () => clearTimeout(t);
  });
  useEffect(() => {
    const el = box.current!, d = disc.current!;
    const base = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200; // 33⅓ rpm, in degrees a second
    let angle = 0, vel = base, dragging = false, lastA = 0, lastT = 0, raf = 0, prev = 0, visible = false;
    const at = (e: PointerEvent) => { const r = d.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180 / Math.PI; };
    const tick = (t: number) => {
      const dt = prev ? Math.min(.05, (t - prev) / 1000) : 0;
      prev = t;
      if (!dragging) { vel += (base - vel) * (1 - Math.exp(-dt * .8)); angle += vel * dt; }
      d.style.transform = `rotate(${angle % 360}deg)`;
      if (dragging || (visible && (base || Math.abs(vel) > .5))) raf = requestAnimationFrame(tick);
      else { raf = 0; prev = 0; }
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) start(); });
    io.observe(el);
    const down = (e: PointerEvent) => {
      if (e.button) return;
      dragging = true; vel = 0; lastA = at(e); lastT = e.timeStamp;
      d.setPointerCapture(e.pointerId); el.classList.add('held'); setTouched(true); lastTouch.current = Date.now(); start();
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const a = at(e);
      let da = a - lastA;
      if (da > 180) da -= 360;
      if (da < -180) da += 360;
      angle += da;
      vel = vel * .4 + da / Math.max(.004, (e.timeStamp - lastT) / 1000) * .6;
      lastA = a; lastT = e.timeStamp;
      d.style.transform = `rotate(${angle % 360}deg)`;
    };
    const up = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false; el.classList.remove('held'); lastTouch.current = Date.now();
      vel = e.timeStamp - lastT > 90 ? 0 : Math.max(-2600, Math.min(2600, vel));
      start();
    };
    d.addEventListener('pointerdown', down);
    d.addEventListener('pointermove', move);
    d.addEventListener('pointerup', up);
    d.addEventListener('pointercancel', up);
    return () => { io.disconnect(); cancelAnimationFrame(raf); d.removeEventListener('pointerdown', down); d.removeEventListener('pointermove', move); d.removeEventListener('pointerup', up); d.removeEventListener('pointercancel', up); };
  }, []);
  const [, title, artist] = crate[now];
  return <div className="player">
    <div className={'record' + (tucked ? ' tuck' : '')} ref={box}>
      {crate.map(([c, t], j) => {
        const k = (j - now + crate.length) % crate.length;
        return <button key={t} type="button" className="sleeve" style={v({ '--k': Math.min(k, 3) })} aria-label={k ? 'Play ' + t : undefined} aria-hidden={k > 2 || undefined} tabIndex={k && k < 3 ? 0 : -1}
          onClick={() => { lastTouch.current = Date.now(); play(j); }}><img src={covers[c]} alt="" width="600" height="600" draggable={false} /></button>;
      })}
      <div className="disc-wrap">
        <div className="disc" ref={disc} aria-hidden="true"><div className="rec-label"><img src={covers[crate[now][0]]} alt="" width="300" height="300" draggable={false} /></div></div>
        <div className="sheen" aria-hidden="true" />
      </div>
    </div>
    <div className="now" aria-live="polite">
      <span><small>Now spinning</small><b>{title}</b> {artist}</span>
      <span className="count">{String(now + 1).padStart(2, '0')} / {String(crate.length).padStart(2, '0')}</span>
      <i className="spin-progress" key={now} aria-hidden="true" />
    </div>
    <p className={'spin-hint' + (touched ? ' gone' : '')}>Drag the record to spin it</p>
  </div>;
}

const features: { name: string; text: string; route?: string; screen: ReactNode; full?: boolean }[] = [
  { name: 'Daily Duel', text: 'Two albums, one pick. See how everyone voted, change your mind, and come back tomorrow to keep your streak.', route: '/', screen: <Duel /> },
  { name: 'Daily Drop', text: 'Three tracks every morning. Save the ones that belong in your library and take a chance on the wildcard.', route: '/drop', screen: <Drop /> },
  { name: 'Pulse', text: 'Join an artist’s room, catch the latest headlines, or share what you’re playing with followers for fifteen minutes.', route: '/pulse', screen: <Pulse /> },
  { name: 'Taste twins', text: 'Rate the music you love and meet listeners who agree with you, and see exactly where you don’t.', route: '/discover', screen: <Twins /> },
  { name: 'Listening clubs', text: 'One album a week. Listen in your own player, then compare scores and favourite tracks with the club.', route: '/clubs', screen: <Club /> },
  { name: 'Trivia', text: 'Five songs, four artists each. How many can you match without looking at the cover?', route: '/trivia', screen: <Trivia /> },
  { name: 'Video reviews', text: 'Film a quick take on an album or count down your ranking. Riffs adds the score card for you.', screen: <Video />, full: true },
];

function Features() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setTimeout(() => setActive(a => (a + 1) % features.length), 6000);
    return () => clearTimeout(t);
  }, [active, paused]);
  const f = features[active];
  return <section id="features" className="section features">
    <div className="wrap">
      <div className="sec-head" data-reveal><p className="label">Features</p><h2>Something to play every day.</h2></div>
      <div className="show" data-reveal>
        <ul className="flist" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
          {features.map((item, i) => <li key={item.name} className={i === active ? 'on' : ''}>
            <button aria-expanded={i === active} onClick={() => { setActive(i); setPaused(true); }} onFocus={() => setPaused(true)}>
              <span>{item.name}</span><i className={'timer' + (paused ? ' hold' : '')} key={active} />
            </button>
            <div className="fbody"><div><p>{item.text}</p>{app && item.route && <a className="link" href={app + item.route}>Open {item.name} <Arrow dir="right" /></a>}</div></div>
          </li>)}
        </ul>
        <div className="show-phone" aria-hidden="true">
          <Phone className={f.full ? 'full' : ''} tab={[0, 0, 1, 1, 1, 0, 0][active]}><div key={active} className="swap">{f.screen}</div></Phone>
        </div>
      </div>
    </div>
  </section>;
}

function Round() {
  const [picks, setPicks] = useState<number[]>([]);
  const [done, setDone] = useState(false);
  const score = answer.filter((id, rank) => picks[rank] === id).length;
  return <section id="play" className="section paper">
    <div className="wrap round">
      <div className="brief" data-reveal>
        <p className="label">Try it</p>
        <h2>Guess the top 5.</h2>
        <p>This sample list starts with a track that runs over seven minutes. Put them in order from first to fifth. Tap again to undo.</p>
      </div>
      <div className="list" data-reveal style={v({ '--d': '.08s' })}>
        {(done ? answer : songs.map((_, i) => i)).map((id, index) => {
          const [name, artist, art] = songs[id];
          const position = picks.indexOf(id) + 1;
          const hit = done && position === index + 1;
          return <button key={id} disabled={done} aria-pressed={!!position}
            onClick={() => setPicks(position ? picks.filter(x => x !== id) : [...picks, id])}
            className={'song' + (position ? ' picked' : '') + (done ? ' revealed' : '') + (hit ? ' hit' : '')}
            style={v({ '--i': index })}>
            <img alt="" src={covers[art]} width="56" height="56" loading="lazy" />
            <span><b>{done && (index + 1) + '. '}{name}</b><small>{artist}</small></span>
            <strong key={position}>{done ? hit ? '✓' : 'You #' + position : position || ''}</strong>
          </button>;
        })}
        <div aria-live="polite" className="controls">
          {done ? <>
            <b className="result">{score} of 5 correct</b>
            <button className="reset" onClick={() => { setPicks([]); setDone(false); }}>Try again</button>
            {app && <a className="btn dark" href={app + '/create'}>Make your own</a>}
          </> : <button className="btn dark check" disabled={picks.length !== 5} onClick={() => setDone(true)}>
            {picks.length === 5 ? 'Check my guesses' : 'Pick #' + (picks.length + 1) + ' of 5'}
          </button>}
        </div>
      </div>
    </div>
  </section>;
}

function Faq() {
  return <section id="faq" className="section paper faq-sec">
    <div className="wrap faq">
      <div data-reveal><p className="label">FAQ</p><h2>Questions</h2></div>
      <div className="qs" data-reveal style={v({ '--d': '.08s' })}>{questions.map(([q, a]) => <details key={q}><summary>{q}<span aria-hidden="true" /></summary><p>{a}</p></details>)}</div>
    </div>
  </section>;
}

const appleIcon = 'M16.4 12.6c0-2.4 2-3.6 2.1-3.6-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.3 1.2 9.7.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8s2.1-1.2 2.9-2.4c.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.4-.9-2.4-4zM14 5.6c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1.1.1 2.1-.6 2.8-1.4z';
const playIcon = 'M3.6 2.2c-.3.3-.4.7-.4 1.2v17.2c0 .5.1.9.4 1.2l9.7-9.8L3.6 2.2zm10.8 10.8 2.8 2.8-11.6 6.6 8.8-9.4zm0-2L5.6 1.6l11.6 6.6-2.8 2.8zm3.9-1.7L21 10.8c.8.5.8 1.8 0 2.3l-2.7 1.5-3.1-3.1 3.1-3.2z';

function Store({ href, icon, label, name }: { href?: string; icon: string; label: string; name: string }) {
  const inner = <><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d={icon} /></svg><span><small>{href ? label : 'Coming soon'}</small>{name}</span></>;
  return href ? <a className="store" href={href}>{inner}</a> : <span className="store soon">{inner}</span>;
}

function Closing() {
  return <section className="closing">
    <div className="wrap closing-grid">
      <div className="closing-in" data-reveal>
      <h2>Your taste deserves an audience.</h2>
      <p>Make your first ranking in a minute. Your friends will have opinions.</p>
      <div className="stores">
        {app && <a className="btn light" href={app}>Open in your browser</a>}
        <Store href={ios} icon={appleIcon} label="Download on the" name="App Store" />
        <Store href={android} icon={playIcon} label="Get it on" name="Google Play" />
        </div>
      </div>
      <Record />
    </div>
  </section>;
}

function FootLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className="flink" href={href}>{children}</a>;
}

const shelfPicks = [5, 12, 20, 2, 22, 1, 23, 9, 0, 10, 24, 11, 6, 3, 18, 28, 4, 13, 7, 25];

function Footer() {
  return <footer className="footer">
    <div className="wrap">
      <div className="foot-top">
        <div className="foot-brand"><Logo /><p>Rank it. Share it. Prove it.</p></div>
        <div className="cols">
          <div><b>Product</b><FootLink href="#how">How it works</FootLink><FootLink href="#features">Features</FootLink><FootLink href="#play">Play a round</FootLink><FootLink href="#faq">FAQ</FootLink></div>
          <div><b>Get Riffs</b>{app && <FootLink href={app}>Web app</FootLink>}{ios ? <FootLink href={ios}>App Store</FootLink> : <span className="soon">App Store, soon</span>}{android ? <FootLink href={android}>Google Play</FootLink> : <span className="soon">Google Play, soon</span>}</div>
          {app && <div><b>Company</b><FootLink href={app + '/legal/privacy'}>Privacy</FootLink><FootLink href={app + '/legal/terms'}>Terms</FootLink><FootLink href={app + '/feedback'}>Feedback</FootLink></div>}
        </div>
      </div>
      <div className="foot-bottom">
        <p>© {new Date().getFullYear()} Riffs. Titles, names and artwork belong to their respective owners and are shown for identification. Riffs does not stream music.</p>
        <a className="top" href="#home">Back to top <Arrow dir="up" /></a>
      </div>
    </div>
    {/* The wordmark, filled with a slowly moving wall of records. */}
    <div className="mega" aria-hidden="true"><div className="mega-fill">{[...shelfPicks, ...shelfPicks].map((c, i) => <img key={i} src={covers[c]} alt="" width="300" height="300" loading="lazy" />)}</div></div>
  </footer>;
}

export default function Landing() {
  useReveal();
  useLogoSpin();
  return <>
    <a className="skip" href="#play">Skip to the game</a>
    <Nav />
    <main id="home">
      <Hero />
      <Story />
      <Features />
      <Round />
      <Faq />
      <Closing />
    </main>
    <Footer />
  </>;
}
