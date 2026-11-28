// Device connection panel and header status pills.
import { h, guard, toast } from './dom.js';

const STATUS_TEXT = { connected: 'Connected', connecting: 'Connecting…', reconnecting: 'Reconnecting…', disconnected: 'Disconnected' };

export function devicePanel(app) {
  const { devices } = app;
  const el = h('div', { class: 'card devices' });
  const liveEls = {};

  function row(kind, label, dev, connect) {
    const status = dev?.status ?? 'disconnected';
    const live = h('span', { class: 'dev-live' });
    liveEls[kind] = live;
    return h('div', { class: 'dev-row' },
      h('span', { class: `dot ${status}` }),
      h('div', { class: 'dev-info' },
        h('div', { class: 'dev-name' }, label, dev ? h('span', { class: 'muted' }, ` · ${dev.name}`) : null),
        h('div', { class: 'muted small' }, dev ? STATUS_TEXT[status] : 'Not connected', ' ', live)),
      dev && status !== 'disconnected'
        ? h('button', { class: 'btn small', onclick: () => devices.disconnect(kind) }, 'Disconnect')
        : h('button', { class: 'btn small primary', onclick: () => guard(connect) }, 'Connect'));
  }

  function render() {
    const t = devices.trainer;
    el.replaceChildren(...[
      h('h2', {}, 'Devices'),
      !devices.bluetoothAvailable
        ? h('p', { class: 'warn' }, 'Web Bluetooth is not available in this browser. Use Chrome or Edge on Windows/Android (Bluefy on iPhone), opened via http://localhost or https.')
        : null,
      row('trainer', 'Smart trainer', t, () => devices.connectTrainer()),
      row('hr', 'Heart rate', devices.hrMonitor, () => devices.connectHr()),
      h('div', { class: 'dev-foot' },
        t?.simulated
          ? h('button', { class: 'btn small ghost', onclick: () => { t.pedaling = !t.pedaling; render(); } },
              t.pedaling ? 'Sim: stop pedaling' : 'Sim: start pedaling')
          : h('button', { class: 'btn small ghost', onclick: () => guard(async () => { await devices.useSimulator(); toast('Simulated trainer connected'); }) },
              'Use simulator (no hardware)')),
    ].filter(Boolean));
  }

  function updateLive() {
    const m = devices.metrics();
    if (liveEls.trainer) liveEls.trainer.textContent = m.power != null ? `${m.power} W · ${m.cadence ?? '--'} rpm` : '';
    if (liveEls.hr) liveEls.hr.textContent = m.hr != null ? `${m.hr} bpm` : '';
  }

  render();
  const offs = [devices.on('status', render), devices.on('data', updateLive)];
  el.cleanup = () => offs.forEach(f => f());
  return el;
}

export function devicePills(app) {
  const { devices } = app;
  const el = h('div', { class: 'pills' });
  const render = () => {
    const pill = (label, dev) => h('span', { class: `pill ${dev?.status ?? 'disconnected'}`, title: dev ? `${dev.name}: ${dev.status}` : 'Not connected' },
      h('span', { class: `dot ${dev?.status ?? 'disconnected'}` }), label);
    el.replaceChildren(pill('Trainer', devices.trainer), pill('HR', devices.hrMonitor));
  };
  render();
  devices.on('status', render);
  el.onclick = () => app.navigate('#/ride');
  return el;
}
