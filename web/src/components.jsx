import React from 'react'

export const ROAST_LABEL = {
  LIGHT: '浅烘', MEDIUM_LIGHT: '中浅烘', MEDIUM: '中烘',
  MEDIUM_DARK: '中深烘', DARK: '深烘',
}

let optionCache = []

export function setOptionCache(list) { optionCache = Array.isArray(list) ? list : [] }
export function optionItems(category) { return optionCache.filter((o) => o.category === category) }
export function optionValues(category) { return optionItems(category).map((o) => o.label || o.value) }
export function optionPairs(category) { return optionItems(category).map((o) => ({ value: o.value, label: o.label || o.value })) }
export function optionLabel(category, value) {
  if (!value) return ''
  return optionItems(category).find((o) => o.value === value)?.label || ROAST_LABEL[value] || value
}
export function optionColor(category, value) {
  return optionItems(category).find((o) => o.value === value)?.color || ''
}
export function optionDefault(category) {
  return optionItems(category).find((o) => o.isDefault)?.value || ''
}

export function optionDefaultDose(value) {
  return optionItems('roastLevel').find((o) => o.value === value)?.defaultDose || 0
}
export function optionRecipe(category, value) {
  return optionItems(category).find((o) => o.value === value)?.recipe || ''
}
export function optionRecipeItems(category, value) {
  const raw = optionItems(category).find((o) => o.value === value)?.recipeItems
  if (Array.isArray(raw)) return raw
  try { return JSON.parse(raw || '[]') } catch (_) { return [] }
}

function contrastText(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#4A2B32' : '#fff'
}

export function daysBetween(from, to = Date.now()) {
  return Math.max(0, Math.floor((to - from) / 86400000))
}

export function fmtNum(value, digits = 2) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return parseFloat(n.toFixed(digits)).toString()
}

export function RoastBadge({ level }) {
  if (!level) return null
  const color = optionColor('roastLevel', level)
  return (
    <span className="roast-badge" style={color ? { background: color, color: contrastText(color) } : undefined}>
      {optionLabel('roastLevel', level)}
    </span>
  )
}

export function StarDisplay({ value = 0, size = 16 }) {
  return (
    <span className="stars" style={{ fontSize: size }}>
      {[0, 1, 2, 3, 4].map((i) => {
        const filled = value - i
        return <span key={i} className={`star ${filled >= 1 ? 'filled' : filled >= 0.5 ? 'half' : ''}`}>★</span>
      })}
    </span>
  )
}

export function StarInput({ value = 0, onChange, size = 30 }) {
  return (
    <span className="stars stars-input" style={{ fontSize: size }}>
      {[0, 1, 2, 3, 4].map((i) => {
        const filled = value - i
        return (
          <span key={i} style={{ position: 'relative', display: 'inline-block' }}>
            <span className={`star ${filled >= 1 ? 'filled' : filled >= 0.5 ? 'half' : ''}`}>★</span>
            <span
              onClick={() => onChange(i + 0.5)}
              style={{ position: 'absolute', left: 0, top: 0, width: '50%', height: '100%', cursor: 'pointer' }}
              title={`${i + 0.5} 星`}
            />
            <span
              onClick={() => onChange(i + 1)}
              style={{ position: 'absolute', right: 0, top: 0, width: '50%', height: '100%', cursor: 'pointer' }}
              title={`${i + 1} 星`}
            />
          </span>
        )
      })}
    </span>
  )
}

export function Field({ label, value, onChange, required, type = 'text', placeholder, options, multi, disabled }) {
  const cls = `field ${required ? 'required' : 'optional'}`
  return (
    <div className={cls}>
      <label className={required ? 'required' : 'optional'}>{label}</label>
      {options ? (
        <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
          <option value="">请选择</option>
          {options.map((o) => {
            const v = typeof o === 'string' ? o : Array.isArray(o) ? o[0] : o.value
            const l = typeof o === 'string' ? o : Array.isArray(o) ? o[1] : o.label
            return <option key={v} value={v}>{l}</option>
          })}
        </select>
      ) : multi ? (
        <textarea value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      ) : (
        <input type={type} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} disabled={disabled} />
      )}
    </div>
  )
}

export function ComboField({ label, value, onChange, suggestions, required, placeholder }) {
  return (
    <div className={`field ${required ? 'required' : 'optional'}`}>
      <label className={required ? 'required' : 'optional'}>{label}</label>
      <input
        list={`dl-${label}`}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      <datalist id={`dl-${label}`}>
        {(suggestions || []).map((s) => <option key={s} value={s} />)}
      </datalist>
    </div>
  )
}

export function Checkbox({ label, checked, onChange }) {
  return (
    <label className="row check-field" style={{ cursor: 'pointer' }}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

export function Modal({ title, children, onClose, actions }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div className="modal-actions">{actions}</div>
      </div>
    </div>
  )
}

export function Empty({ text }) {
  return <div className="empty">{text}</div>
}
