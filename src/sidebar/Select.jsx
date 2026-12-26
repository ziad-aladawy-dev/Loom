import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Icon } from './icons';
import { app } from './state';
import { useStore } from '../lib/store';
import { glide } from '../lib/bridge';

/**
 * Styled dropdown that matches Glide's glass instead of native OS menus.
 * options: [{ value, label, icon?, hint? }]. Opens in a portal so scrolling panels never clip it.
 */
export function Select({ value, onChange, options = [], className = '', placeholder = 'Select', disabled, ariaLabel, menuWidth, size = 'md' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [active, setActive] = useState(-1);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const panelOpen = useStore(app, (s) => s.open);
  const cur = options.find((o) => String(o.value) === String(value));
  const isSel = (o) => String(o.value) === String(value);

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const mh = Math.min(238, Math.max(40, options.length * 30 + 10));
    const below = window.innerHeight - r.bottom;
    const up = below < mh + 10 && r.top > below;
    const w = Math.max(r.width, menuWidth || 0);
    let left = r.left;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - 8 - w;
    left = Math.max(8, left);
    setPos({ left, top: up ? r.top - Math.min(mh, r.top - 8) - 6 : r.bottom + 6, width: w, maxH: mh, up });
  };
  const show = () => {
    if (disabled) return;
    place();
    setActive(Math.max(0, options.findIndex(isSel)));
    setOpen(true);
  };
  const close = () => setOpen(false);
  const choose = (o) => {
    onChange && onChange(o.value);
    close();
    if (btnRef.current) btnRef.current.focus();
  };

  // The menu lives in a portal outside .content; main keeps the panel alive while it is open,
  // and the menu closes with the panel so reopening never shows a stale popup.
  useEffect(() => {
    if (!open) return undefined;
    glide.send('panel:popup', true);
    return () => glide.send('panel:popup', false);
  }, [open]);
  useEffect(() => {
    if (!panelOpen) setOpen(false);
  }, [panelOpen]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      if (btnRef.current && btnRef.current.contains(e.target)) return;
      setOpen(false);
    };
    const onScroll = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      place();
    };
    const onResize = () => place();
    document.addEventListener('pointerdown', onDoc, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDoc, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, options.length]);

  useEffect(() => {
    if (!open || active < 0) return;
    const el = menuRef.current && menuRef.current.querySelectorAll('.sel-opt')[active];
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const onKeyDown = (e) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options[active]) choose(options[active]); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
  };

  // The menu is portalled to <body>; copy the theme/tone classes plus the live accent variables
  // so every CSS variable resolves exactly as it does inside the panel.
  const stage = typeof document === 'undefined' ? null : document.querySelector('.stage');
  const themeClass = stage ? [...stage.classList].filter((c) => /^(theme|tone)-/.test(c)).join(' ') : '';
  const accentVars = {};
  if (stage) {
    for (const k of ['--accent', '--accent-rgb', '--on-accent', '--knob-on']) {
      const v = stage.style.getPropertyValue(k);
      if (v) accentVars[k] = v;
    }
  }

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className={'sel ' + (size === 'sm' ? 'sm ' : '') + (open ? 'open ' : '') + className}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel || placeholder}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKeyDown}
      >
        <span className="sel-label">{cur ? cur.label : placeholder}</span>
        <motion.span className="sel-chev" animate={{ rotate: open ? 180 : 0 }} transition={{ type: 'spring', stiffness: 520, damping: 32 }}>
          <Icon name="chevDown" size={11} />
        </motion.span>
      </button>
      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div
              ref={menuRef}
              className={'sel-menu ' + themeClass}
              role="listbox"
              aria-label={ariaLabel || placeholder}
              style={{ ...accentVars, position: 'fixed', left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.maxH, zIndex: 400 }}
              initial={{ opacity: 0, scale: 0.96, y: pos.up ? 4 : -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
              transition={{ type: 'spring', stiffness: 520, damping: 36 }}
              onKeyDown={onKeyDown}
            >
              {options.map((o, i) => (
                <button
                  type="button"
                  key={String(o.value)}
                  role="option"
                  aria-selected={isSel(o)}
                  className={'sel-opt' + (isSel(o) ? ' on' : '') + (i === active ? ' act' : '')}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => choose(o)}
                >
                  {o.icon && <span className="sel-ico">{o.icon}</span>}
                  <span className="sel-opt-label">{o.label}</span>
                  {o.hint && <span className="sel-hint">{o.hint}</span>}
                  {isSel(o) && <span className="sel-tick"><Icon name="check" size={11} weight="bold" /></span>}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
