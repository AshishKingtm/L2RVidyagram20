export const APP_ICON = 'https://i.ibb.co/GfN6H9cB/IMG-20261128-091909-354.jpg';
export const TELEGRAM_URL = 'https://t.me/GBFreestudy';

// Deterministic gradient / badge generation for batches without thumbnails
export function getBatchBanner(title: string): { bg: string; badge: string; icon: string } {
  const lower = title.toLowerCase();
  if (lower.includes('math')) {
    return {
      bg: 'from-blue-900 via-indigo-950 to-slate-950',
      badge: 'MATHS SPECIAL',
      icon: '📐'
    };
  }
  if (lower.includes('english') || lower.includes('vocab') || lower.includes('grammer') || lower.includes('comprehension')) {
    return {
      bg: 'from-sky-900 via-slate-900 to-indigo-950',
      badge: 'ENGLISH SPECIAL',
      icon: '📖'
    };
  }
  if (lower.includes('reasoning')) {
    return {
      bg: 'from-cyan-900 via-blue-950 to-slate-950',
      badge: 'REASONING SPECIAL',
      icon: '🧠'
    };
  }
  if (lower.includes('science')) {
    return {
      bg: 'from-teal-900 via-slate-900 to-blue-950',
      badge: 'SCIENCE SPECIAL',
      icon: '🔬'
    };
  }
  if (lower.includes('gs') || lower.includes('gk')) {
    return {
      bg: 'from-emerald-950 via-slate-900 to-indigo-950',
      badge: 'GENERAL STUDIES',
      icon: '🌍'
    };
  }
  if (lower.includes('railway') || lower.includes('vande')) {
    return {
      bg: 'from-amber-950 via-slate-900 to-blue-950',
      badge: 'RAILWAY SPECIAL',
      icon: '🚂'
    };
  }
  if (lower.includes('ai') || lower.includes('graphic') || lower.includes('video editing')) {
    return {
      bg: 'from-purple-950 via-indigo-950 to-slate-950',
      badge: 'MASTERY COURSE',
      icon: '⚡'
    };
  }
  return {
    bg: 'from-blue-950 via-slate-900 to-purple-950',
    badge: 'PREMIUM BATCH',
    icon: '🎯'
  };
}

export function formatDuration(durationText?: string, secsStr?: string): string {
  if (secsStr && parseInt(secsStr, 10) > 0) {
    let s = parseInt(secsStr, 10);
    const h = Math.floor(s / 3600);
    s %= 3600;
    const m = Math.floor(s / 60);
    s %= 60;
    if (h > 0) {
      return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    }
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }
  if (durationText) {
    return durationText.replace('mins', ':').replace('secs', '').replace(/\s+/g, '');
  }
  return '';
}

export function formatDateTime(dateStr?: string): string {
  if (!dateStr) return 'Available';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

export function formatTimer(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

const ALLOWED_TAGS = new Set([
  'P', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'SUB', 'SUP', 'SPAN', 'DIV',
  'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'IMG',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'CODE', 'HR', 'MATH'
]);

const ALLOWED_ATTRS = new Set(['src', 'alt', 'colspan', 'rowspan', 'width', 'height', 'class']);

/**
 * Safely sanitizes rich HTML returned by Vidyagram test questions, options,
 * instructions, and solutions by allowlisting tags/attributes and removing
 * executable content, inline event handlers, and unsafe URLs.
 */
export function sanitizeHtml(rawHtml?: string): string {
  const input = String(rawHtml || '');
  if (!input.trim()) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return input.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(input, 'text/html');

  const cleanNode = (node: Node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        const tag = el.tagName.toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'LINK' || tag === 'META') {
          el.remove();
          continue;
        }
        if (!ALLOWED_TAGS.has(tag)) {
          cleanNode(el);
          const frag = document.createDocumentFragment();
          while (el.firstChild) frag.appendChild(el.firstChild);
          el.replaceWith(frag);
          continue;
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === 'src') {
            const val = attr.value.trim();
            if (!/^(https?:\/\/|data:image\/(?:png|jpeg|jpg|gif|webp);base64,|\/api\/img_proxy)/i.test(val)) {
              el.removeAttribute(attr.name);
            } else if (/^https?:\/\//i.test(val) && !val.startsWith('/api/img_proxy')) {
              el.setAttribute('src', `/api/img_proxy?url=${encodeURIComponent(val)}`);
              el.setAttribute('referrerpolicy', 'no-referrer');
            }
          }
        }
        cleanNode(el);
      } else if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
      }
    }
  };

  cleanNode(doc.body);
  return doc.body.innerHTML;
}

export function stripHtml(rawHtml?: string): string {
  const input = String(rawHtml || '');
  if (!input) return '';
  return input.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}
