import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { Field, Modal } from '../components'

const CATEGORIES = [
  ['roastLevel', '烘焙度'], ['drinkType', '饮品类型'], ['basketType', '粉碗型号'],
  ['processMethod', '处理法'], ['roaster', '烘焙商'], ['varietal', '豆种'],
  ['purchaseChannel', '采购渠道'], ['milkType', '奶种'],
]

function OptionManager({ onChanged }) {
  const [category, setCategory] = useState('roastLevel')
  const [items, setItems] = useState([])
  const [deleted, setDeleted] = useState([])
  const [msg, setMsg] = useState('')

  useEffect(() => {
    api.get(`/api/options?category=${encodeURIComponent(category)}`).then((list) => {
      setItems(list); setDeleted([])
    })
  }, [category])

  const update = (i, key, value) => setItems((cur) => cur.map((o, j) => (j === i ? { ...o, [key]: value } : o)))
  const move = (i, delta) => setItems((cur) => {
    const j = i + delta
    if (j < 0 || j >= cur.length) return cur
    const next = [...cur]
    ;[next[i], next[j]] = [next[j], next[i]]
    return next
  })
  const remove = (i) => {
    const item = items[i]
    if (item.id) setDeleted((d) => [...d, item.id])
    setItems((cur) => cur.filter((_, j) => j !== i))
  }
  const setDefault = (i) => setItems((cur) => cur.map((o, j) => ({ ...o, isDefault: j === i })))

  const save = async () => {
    if (items.some((o) => !String(o.value || '').trim())) { setMsg('选项值不能为空'); return }
    try {
      await api.put('/api/options', { category, items, deletedIds: deleted })
      setMsg('已保存')
      const list = await api.get(`/api/options?category=${encodeURIComponent(category)}`)
      setItems(list); setDeleted([])
      if (onChanged) await onChanged()
    } catch (err) {
      setMsg('保存失败：' + err.message)
    }
    setTimeout(() => setMsg(''), 2500)
  }

  return (
    <div className="card" style={{ gridColumn: '1 / -1' }}>
      <div className="title">选项管理</div>
      <div className="muted small" style={{ marginBottom: 10 }}>
        统一维护所有下拉选项：可新增、修改、删除、调整顺序。烘焙度还可设置标签颜色和默认粉量。
      </div>
      <div className="chips">
        {CATEGORIES.map(([value, label]) => (
          <button key={value} className={`chip ${category === value ? 'active' : ''}`} onClick={() => setCategory(value)}>{label}</button>
        ))}
      </div>
      <div className={`option-head muted small ${category === 'roastLevel' ? 'roast' : ''}`}>
        <span>值</span><span>显示名称</span>
        {category === 'roastLevel' && <><span>颜色</span><span>默认粉量 g</span></>}
        <span>操作</span>
      </div>
      {items.map((o, i) => (
        <div className={`option-row ${category === 'roastLevel' ? 'roast' : ''}`} key={o.id || `new-${i}`}>
          <input value={o.value || ''} onChange={(e) => update(i, 'value', e.target.value)} placeholder="如 MEDIUM" />
          <input value={o.label || ''} onChange={(e) => update(i, 'label', e.target.value)} placeholder="显示名称" />
          {category === 'roastLevel' && <>
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : '#8D5524'}
              onChange={(e) => update(i, 'color', e.target.value)} />
            <input type="number" step="0.5" value={o.defaultDose || 0}
              onChange={(e) => update(i, 'defaultDose', Number(e.target.value))} />
          </>}
          <span className="row" style={{ gap: 4 }}>
            <button className={`btn btn-sm ${o.isDefault ? '' : 'btn-outline'}`} title="设为默认"
              onClick={() => setDefault(i)}>{o.isDefault ? '默认' : '设为默认'}</button>
            <button className="btn btn-sm btn-outline" title="上移" onClick={() => move(i, -1)}>↑</button>
            <button className="btn btn-sm btn-outline" title="下移" onClick={() => move(i, 1)}>↓</button>
            <button className="btn btn-sm btn-danger" title="删除" onClick={() => remove(i)}>×</button>
          </span>
        </div>
      ))}
      <div className="row" style={{ marginTop: 10, gap: 8 }}>
        <button className="btn btn-sm btn-outline" onClick={() => setItems((cur) => [...cur, { id: 0, value: '', label: '', color: '', defaultDose: 0, isDefault: false }])}>＋ 新增</button>
        <button className="btn btn-sm" onClick={save}>保存选项</button>
        {msg && <span className="muted small">{msg}</span>}
      </div>
    </div>
  )
}

export function SettingsPage({ onOptionsChanged }) {
  const [settings, setSettings] = useState(null)
  const [form, setForm] = useState({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { api.get('/api/settings').then((s) => { setSettings(s); setForm(s) }) }, [])

  const save = async () => {
    await api.post('/api/settings', form)
    setSettings({ ...form })
    setMsg('设置已保存')
    setTimeout(() => setMsg(''), 2000)
  }

  const doExport = () => { window.location.href = '/api/export' }
  const doImport = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!confirm('导入将覆盖当前所有数据，确定继续？')) return
    setBusy(true)
    try {
      const text = await file.text()
      await api.post('/api/import', JSON.parse(text))
      setMsg('导入成功，请刷新页面')
    } catch (err) {
      setMsg('导入失败：' + err.message)
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  if (!settings) return <div className="empty">加载中...</div>

  return (
    <>
      <div className="settings-grid">
        <OptionManager onChanged={onOptionsChanged} />

        <div className="card">
          <div className="title">默认粉量</div>
          <div className="muted small" style={{ marginBottom: 10 }}>无萃取记录时用于估算剩余次数</div>
          <Field label="浅烘 / 中浅烘 (g)" type="number" value={form.doseLight} onChange={(v) => setForm({ ...form, doseLight: Number(v) })} />
          <div style={{ marginTop: 10 }}><Field label="中烘 (g)" type="number" value={form.doseMedium} onChange={(v) => setForm({ ...form, doseMedium: Number(v) })} /></div>
          <div style={{ marginTop: 10 }}><Field label="中深 / 深烘 (g)" type="number" value={form.doseDark} onChange={(v) => setForm({ ...form, doseDark: Number(v) })} /></div>
          <button className="btn btn-block" style={{ marginTop: 16 }} onClick={save}>保存设置</button>
        </div>

        <div className="card">
          <div className="title">数据管理</div>
          <div className="muted small" style={{ marginBottom: 12 }}>数据保存在 NAS 的 Docker 数据卷中，卸载浏览器不影响数据。</div>
          <button className="btn btn-outline btn-block" onClick={doExport}>导出备份文件</button>
          <div style={{ marginTop: 10 }}>
            <label className="btn btn-outline btn-block" style={{ display: 'block', textAlign: 'center' }}>
              {busy ? '处理中...' : '从备份文件恢复'}
              <input type="file" accept="application/json" onChange={doImport} style={{ display: 'none' }} />
            </label>
          </div>
        </div>

        <div className="card">
          <div className="title">使用提示</div>
          <div className="muted small">电脑端可使用左侧导航快速切换；手机浏览器中选择“添加到主屏幕”，即可像 App 一样使用。</div>
        </div>
      </div>

      {msg && <div className="card" style={{ textAlign: 'center', color: 'var(--primary)' }}>{msg}</div>}
    </>
  )
}
