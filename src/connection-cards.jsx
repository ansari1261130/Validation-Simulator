import React, { useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

const roots = new WeakMap();
const controls = new WeakMap();

function ConnectionControl({ tag, attributes, children }) {
  const [overrides, setOverrides] = useState({});
  const current = useRef(null);
  const ref = useCallback((node) => {
    if (current.current) controls.delete(current.current);
    current.current = node;
    if (node) controls.set(node, setOverrides);
  }, []);
  return React.createElement(tag, { ...attributes, ...overrides, ref }, ...children);
}

function element(tag, props = {}, ...children) {
  const attributes = {};
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false && key.startsWith('on')) continue;
    if (key === 'class') attributes.className = value;
    else if (key === 'for') attributes.htmlFor = value;
    else if (key === 'spellcheck') attributes.spellCheck = value;
    else if (key === 'autocomplete') attributes.autoComplete = value;
    else if (key === 'tabindex') attributes.tabIndex = value;
    else if (key === 'selected') continue;
    else if (key === 'style' && typeof value === 'string') {
      attributes.style = Object.fromEntries(value.split(';').filter((part) => part.trim()).map((part) => {
        const index = part.indexOf(':');
        return [part.slice(0, index).trim().replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), part.slice(index + 1).trim()];
      }));
    } else if (key.startsWith('on')) {
      const event = key.slice(2);
      if (event === 'input') attributes.onChange = value;
      else if (event === 'change') attributes[tag === 'input' && props.oninput ? 'onBlur' : 'onChange'] = value;
      else attributes[`on${event[0].toUpperCase()}${event.slice(1)}`] = value;
    } else attributes[key] = value;
  }
  const kids = children.flat(Infinity).filter((child) => child != null && child !== false);
  if (tag === 'select' && attributes.value === undefined) {
    const options = children.flat(Infinity);
    const selected = options.find((option) => option?.props?.['data-selected']);
    attributes.defaultValue = selected?.props.value ?? options[0]?.props?.value;
  }
  if (tag === 'option' && props.selected) attributes['data-selected'] = true;
  if (['input', 'textarea', 'select'].includes(tag) && attributes.value !== undefined) {
    attributes.defaultValue = attributes.value;
    delete attributes.value;
  }
  return ['input', 'textarea', 'select', 'button'].includes(tag)
    ? React.createElement(ConnectionControl, { tag, attributes, children: kids })
    : React.createElement(tag, attributes, ...kids);
}

function ConnectionCard({ children }) {
  return <>{children}</>;
}

function ConnectionHelp({ help, technical }) {
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(null);
  const [error, setError] = useState('');
  async function check() {
    setBusy(true); setError('');
    try { setScan(await window.api('/api/prereqs', {})); }
    catch (failure) { setError(`Could not check: ${failure.message}`); }
    finally { setBusy(false); }
  }
  return <div className="help">
    <div className="help-title">{help.title}</div>
    <p>{help.summary}</p>
    <ol>{help.steps.map((step, index) => <li key={index}>{step.text}
      {step.command && <div className="help-cmd"><code>{step.command}</code>
        <button className="link" aria-label={`Copy: ${step.command}`} onClick={() => window.copyText(step.command)}>Copy</button></div>}
    </li>)}</ol>
    {help.note && <p className="muted">{help.note}</p>}
    <div className="help-actions"><button className="soft" disabled={busy} onClick={check}>{busy ? 'Checking...' : 'Check this computer'}</button></div>
    {error && <p role="alert">{error}</p>}
    {scan && <div className="help-check" aria-live="polite">{window.SetupHelp.checklist(scan).map((item) =>
      <div key={item.label} className={`help-item ${item.ok ? 'ok' : 'bad'}`}><span>{item.ok ? '\u2713' : '\u2717'}</span><b>{item.label}</b><span className="muted">{item.detail}</span></div>)}</div>}
    <details className="help-tech"><summary>Technical details</summary><pre>{technical}</pre></details>
  </div>;
}

window.ConnectionCards = {
  element,
  help: (help, technical) => <ConnectionHelp help={help} technical={technical} />,
  updateControls(updates) {
    flushSync(() => {
      for (const { element, attributes } of updates) {
        const update = controls.get(element);
        if (update) update((current) => Object.entries(attributes).every(([key, value]) => current[key] === value)
          ? current : { ...current, ...attributes });
        else Object.assign(element, attributes);
      }
    });
  },
  mount(props, ...children) {
    const container = document.createElement('div');
    container.className = props.class;
    const root = createRoot(container);
    roots.set(container, root);
    flushSync(() => root.render(<ConnectionCard>{children}</ConnectionCard>));
    return container;
  },
  clear(container) {
    for (const child of container.children) {
      const root = roots.get(child);
      if (root) {
        root.unmount();
        roots.delete(child);
      }
    }
  },
};
