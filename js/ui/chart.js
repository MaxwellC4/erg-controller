// SVG workout profile. Static shapes are drawn once; during a ride only the
// progress overlay, cursor and power line are updated (cheap on slow laptops).
import { s } from './dom.js';
import { toPct, zoneColor, totalDuration } from '../workout/model.js';

const H = 100;

function scaleMax(segs, ftp) {
  let m = 120;
  for (const g of segs) if (g.unit !== 'free') m = Math.max(m, toPct(g, g.from, ftp), toPct(g, g.to, ftp));
  return m * 1.08;
}

function drawSegments(segs, ftp, max) {
  const y = pct => H - (pct / max) * H;
  return segs.map(g => {
    const x0 = g.start, x1 = g.start + g.dur;
    if (g.unit === 'free') {
      return s('rect', { x: x0, y: y(50), width: g.dur, height: H - y(50), class: 'seg-free' });
    }
    const a = toPct(g, g.from, ftp), b = toPct(g, g.to, ftp);
    return s('polygon', {
      points: `${x0},${H} ${x0},${y(a)} ${x1},${y(b)} ${x1},${H}`,
      fill: zoneColor((a + b) / 2),
      class: 'seg',
    });
  });
}

export function profileSvg(segs, ftp, { className = 'profile' } = {}) {
  const total = Math.max(1, totalDuration(segs));
  const max = scaleMax(segs, ftp);
  return s('svg', { viewBox: `0 0 ${total} ${H}`, preserveAspectRatio: 'none', class: className },
    drawSegments(segs, ftp, max),
    s('line', { x1: 0, x2: total, y1: H - (100 / max) * H, y2: H - (100 / max) * H, class: 'ftp-line' }));
}

export class RideChart {
  constructor(segs, ftp) {
    this.segs = segs;
    this.ftp = ftp;
    this.free = !segs.length;
    this.total = this.free ? 1800 : totalDuration(segs);
    this.max = this.free ? 160 : scaleMax(segs, ftp);
    this.points = [];
    this.done = s('rect', { x: 0, y: 0, width: 0, height: H, class: 'done' });
    this.cursor = s('line', { x1: 0, x2: 0, y1: 0, y2: H, class: 'cursor' });
    this.line = s('polyline', { points: '', class: 'power-line' });
    this.ftpLine = s('line', { x1: 0, x2: this.total, y1: this._y(100), y2: this._y(100), class: 'ftp-line' });
    this.el = s('svg', { viewBox: `0 0 ${this.total} ${H}`, preserveAspectRatio: 'none', class: 'ride-chart' },
      drawSegments(segs, ftp, this.max), this.ftpLine, this.done, this.line, this.cursor);
  }

  _y(pct) { return Math.max(0, H - (pct / this.max) * H); }

  // t = workout clock seconds, watts = smoothed power
  addPower(t, watts) {
    if (watts == null) return;
    while (this.points.length && this.points[this.points.length - 1].t >= t) this.points.pop();
    this.points.push({ t, y: this._y((watts / this.ftp) * 100) });
    this.line.setAttribute('points', this.points.map(p => `${p.t.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
  }

  update(t) {
    if (t > this.total) {
      // Free ride or overtime: extend the time axis.
      this.total = this.free ? this.total + 1800 : Math.ceil(t / 300) * 300 + 300;
      this.el.setAttribute('viewBox', `0 0 ${this.total} ${H}`);
      this.ftpLine.setAttribute('x2', this.total);
    }
    this.done.setAttribute('width', Math.max(0, t));
    this.cursor.setAttribute('x1', t);
    this.cursor.setAttribute('x2', t);
  }
}
