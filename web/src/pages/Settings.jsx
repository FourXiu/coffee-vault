import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { Field, Modal } from '../components'
import { ingredientKindLabel } from '../cost'

const INGREDIENT_KINDS = [
  ['MILK', '牛奶'], ['COCONUT_WATER', '椰子水'], ['COCONUT_MILK', '椰乳'],
  ['OAT_MILK', '燕麦奶'], ['SYRUP', '糖浆'], ['OTHER', '其他'],
]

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
  const [purchases, setPurchases] = useState([])

  useEffect(() => { api.get('/api/ingredients').then(setPurchases) }, [])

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
      <div className={`option-head muted small ${category === 'roastLevel' ? 'roast' : ''} ${category === 'drinkType' ? 'drink' : ''}`}>
        <span>值</span><span>显示名称</span>
        {category === 'roastLevel' && <><span>颜色</span><span>默认粉量 g</span></>}
        {category === 'drinkType' && <span>绑定配方</span>}
        <span>操作</span>
      </div>
      {items.map((o, i) => (
        <div className={`option-row ${category === 'roastLevel' ? 'roast' : ''} ${category === 'drinkType' ? 'drink' : ''}`} key={o.id || `new-${i}`}>
          <input value={o.value || ''} onChange={(e) => update(i, 'value', e.target.value)} placeholder="如 MEDIUM" />
          <input value={o.label || ''} onChange={(e) => update(i, 'label', e.target.value)} placeholder="显示名称" />
          {category === 'roastLevel' && <>
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : '#8D5524'}
              onChange={(e) => update(i, 'color', e.target.value)} />
            <input type="number" step="0.5" value={o.defaultDose || 0}
              onChange={(e) => update(i, 'defaultDose', Number(e.target.value))} />
          </>}
          {category === 'drinkType' && <div>
            <input value={o.recipe || ''} onChange={(e) => update(i, 'recipe', e.target.value)} placeholder="配方备注（选填）" />
            <details style={{ marginTop: 4 }}>
              <summary className="muted small">配方原料（每份浓缩）</summary>
              {(() => {
                let list = Array.isArray(o.recipeItems) ? o.recipeItems : []
                try { if (!list.length && o.recipeItems) list = JSON.parse(o.recipeItems) } catch (_) {}
                return (list || []).map((item, j) => (
                  <div key={j} className="row" style={{ gap: 4, marginTop: 4 }}>
                    <select value={String(item.ingredientId || '')} onChange={(e) => update(i, 'recipeItems', list.map((x, k) => k === j ? { ...x, ingredientId: Number(e.target.value) } : x))}>
                      <option value="">选择原料</option>
                      {purchases.map((p) => <option key={p.id} value={p.id}>{ingredientKindLabel(p.kind)} · {p.name}</option>)}
                    </select>
                    <input type="number" min="0" step="1" style={{ width: 80 }} value={item.amountMl || ''} onChange={(e) => update(i, 'recipeItems', list.map((x, k) => k === j ? { ...x, amountMl: Number(e.target.value) } : x))} placeholder="ml" />
                    <button className="btn btn-sm btn-danger" onClick={() => update(i, 'recipeItems', list.filter((_, k) => k !== j))}>×</button>
                  </div>
                ))
              })()}
              <button className="btn btn-sm btn-outline" style={{ marginTop: 4 }} onClick={() => {
                let list = Array.isArray(o.recipeItems) ? o.recipeItems : []
                try { if (!list.length && o.recipeItems) list = JSON.parse(o.recipeItems) } catch (_) {}
                update(i, 'recipeItems', [...(list || []), { ingredientId: purchases[0]?.id || '', amountMl: '' }])
              }}>＋ 原料</button>
            </details>
          </div>}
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
        <button className="btn btn-sm btn-outline" onClick={() => setItems((cur) => [...cur, { id: 0, value: '', label: '', color: '', defaultDose: 0, recipe: '', isDefault: false }])}>＋ 新增</button>
        <button className="btn btn-sm" onClick={save}>保存选项</button>
        {msg && <span className="muted small">{msg}</span>}
      </div>
    </div>
  )
}

function IngredientManager() {
  const [items, setItems] = useState([])
  const [original, setOriginal] = useState([])
  const [msg, setMsg] = useState('')
  useEffect(() => { api.get('/api/ingredients').then((list) => { setItems(list); setOriginal(list) }) }, [])
  const update = (i, key, value) => setItems((cur) => cur.map((o, j) => j === i ? { ...o, [key]: value } : o))
  const localTime = (ms) => {
    if (!ms) return ''
    const d = new Date(ms)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const timeValue = (text) => text ? new Date(text).getTime() : 0
  const historyOf = (o) => {
    let list = Array.isArray(o.priceHistory) ? o.priceHistory : []
    try { if (!list.length && typeof o.priceHistory === 'string') list = JSON.parse(o.priceHistory || '[]') } catch (_) {}
    if (!list.length && o.id) list = [{ name: o.name, price: o.price, volumeMl: o.volumeMl, effectiveAt: 0 }]
    return list
  }
  const updateHistory = (i, hIndex, key, value) => {
    const history = historyOf(items[i]).map((x, j) => j === hIndex ? { ...x, [key]: value } : x)
    update(i, 'priceHistory', JSON.stringify(history))
  }
  const save = async () => {
    try {
      const payload = items.map((o) => {
        const old = original.find((x) => x.id === o.id)
        const changed = old && (old.name !== o.name || old.price !== Number(o.price) || old.volumeMl !== Number(o.volumeMl))
        if (changed && !timeValue(o.changeEffectiveAt)) throw new Error(`修改原料「${o.name}」时请填写生效时间`)
        return { ...o, price: Number(o.price), volumeMl: Number(o.volumeMl),
          priceHistory: JSON.stringify(historyOf(o)), changeEffectiveAt: timeValue(o.changeEffectiveAt) }
      })
      const list = await api.put('/api/ingredients', { items: payload })
      setItems(list); setOriginal(list); setMsg('原料及变更记录已保存')
    } catch (e) { setMsg('保存失败：' + e.message) }
    setTimeout(() => setMsg(''), 3500)
  }
  return (
    <div className="card" style={{ gridColumn: '1 / -1' }}>
      <div className="title">原料采购与成本</div>
      <div className="muted small" style={{ marginBottom: 10 }}>修改品牌、容量或价格时必须填写生效时间：更早的萃取记录不变，之后的记录按时间更新。展开“价格变更记录”可查看、修改或新增历史变更。删除后需点击「保存原料」生效。</div>
      <datalist id="ingredient-kind-options">
        {INGREDIENT_KINDS.map(([value, label]) => <option key={value} value={label}>{label}</option>)}
      </datalist>
      {items.map((o, i) => (
        <div className="option-row ingredient-row" key={o.id || `new-${i}`}>
          <input list="ingredient-kind-options" value={ingredientKindLabel(o.kind)} onChange={(e) => update(i, 'kind', e.target.value)} placeholder="原料类型" />
          <input value={o.name} onChange={(e) => update(i, 'name', e.target.value)} placeholder="型号 / 品牌" />
          <input type="number" min="0" step="1" value={o.volumeMl} onChange={(e) => update(i, 'volumeMl', Number(e.target.value))} placeholder="每瓶 ml" />
          <input type="number" min="0" step="0.01" value={o.price} onChange={(e) => update(i, 'price', Number(e.target.value))} placeholder="每瓶 ¥" />
          {original.find((x) => x.id === o.id) && (original.find((x) => x.id === o.id).name !== o.name || original.find((x) => x.id === o.id).price !== Number(o.price) || original.find((x) => x.id === o.id).volumeMl !== Number(o.volumeMl)) &&
            <input type="datetime-local" value={o.changeEffectiveAt ? localTime(timeValue(o.changeEffectiveAt)) : ''} onChange={(e) => update(i, 'changeEffectiveAt', e.target.value)} title="变更生效时间" />}
          <details style={{ gridColumn: '1 / -1' }}>
            <summary className="muted small">价格变更记录（{historyOf(o).length}）</summary>
            {historyOf(o).map((entry, j) => (
              <div className="row" key={j} style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                <input value={entry.name} onChange={(e) => updateHistory(i, j, 'name', e.target.value)} placeholder="品牌" />
                <input type="number" min="0" step="0.01" value={entry.price} onChange={(e) => updateHistory(i, j, 'price', Number(e.target.value))} placeholder="价格" style={{ width: 90 }} />
                <input type="number" min="0" value={entry.volumeMl} onChange={(e) => updateHistory(i, j, 'volumeMl', Number(e.target.value))} placeholder="容量 ml" style={{ width: 90 }} />
                <input type="datetime-local" value={localTime(entry.effectiveAt)} onChange={(e) => updateHistory(i, j, 'effectiveAt', timeValue(e.target.value))} />
                <button className="btn btn-sm btn-danger" onClick={() => update(i, 'priceHistory', JSON.stringify(historyOf(o).filter((_, k) => k !== j)))}>删除</button>
              </div>
            ))}
            <button className="btn btn-sm btn-outline" style={{ marginTop: 4 }} onClick={() => update(i, 'priceHistory', JSON.stringify([...historyOf(o), { name: o.name, price: Number(o.price), volumeMl: Number(o.volumeMl), effectiveAt: Date.now() }]))}>＋ 新增变更记录</button>
          </details>
          <button className="btn btn-sm btn-danger" onClick={() => {
            if (confirm(`删除原料「${ingredientKindLabel(o.kind)} · ${o.name}」？历史萃取记录和成本会保留。`)) {
              setItems((cur) => cur.filter((_, j) => j !== i))
            }
          }}>删除</button>
        </div>
      ))}
      <div className="row" style={{ marginTop: 10, gap: 8 }}>
        <button className="btn btn-sm btn-outline" onClick={() => setItems((cur) => [...cur, { id: 0, kind: '其他', name: '', volumeMl: 250, price: 0 }])}>＋ 新增原料</button>
        <button className="btn btn-sm" onClick={save}>保存原料</button>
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

  const testAmbient = async () => {
    await api.post('/api/settings', form)
    setSettings({ ...form })
    setBusy(true)
    try {
      const res = await api.get('/api/ambient')
      if (!res.configured) setMsg('请先填写 HA 地址、令牌和实体 ID')
      else if (res.ambientTemp == null && res.ambientHumidity == null)
        setMsg('已连接 HA，但未读到温湿度，请检查实体 ID 是否正确')
      else setMsg(`连接成功：${res.ambientTemp ?? '—'}℃ / ${res.ambientHumidity ?? '—'}%`)
    } catch (err) {
      setMsg('连接失败：' + err.message)
    } finally {
      setBusy(false)
      setTimeout(() => setMsg(''), 4000)
    }
  }

  const doExport = () => { window.location.href = '/api/export' }
  const doAmbientDownload = () => { window.location.href = '/api/ambient/readings/download' }
  const doAmbientUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setBusy(true)
    try {
      const parsed = JSON.parse(await file.text())
      const readings = Array.isArray(parsed) ? parsed : parsed.readings
      if (!Array.isArray(readings)) throw new Error('文件中没有读数列表')
      const res = await api.post('/api/ambient/readings/upload', { readings })
      setMsg(`读数记录已上传合并，现有 ${res.count} 条`)
    } catch (err) {
      setMsg('上传失败：' + err.message)
    } finally {
      setBusy(false)
      e.target.value = ''
      setTimeout(() => setMsg(''), 4000)
    }
  }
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
        <IngredientManager />

        <div className="card">
          <div className="title">默认粉量</div>
          <div className="muted small" style={{ marginBottom: 10 }}>无萃取记录时用于估算剩余次数</div>
          <Field label="浅烘 / 中浅烘 (g)" type="number" value={form.doseLight} onChange={(v) => setForm({ ...form, doseLight: Number(v) })} />
          <div style={{ marginTop: 10 }}><Field label="中烘 (g)" type="number" value={form.doseMedium} onChange={(v) => setForm({ ...form, doseMedium: Number(v) })} /></div>
          <div style={{ marginTop: 10 }}><Field label="中深 / 深烘 (g)" type="number" value={form.doseDark} onChange={(v) => setForm({ ...form, doseDark: Number(v) })} /></div>
          <button className="btn btn-block" style={{ marginTop: 16 }} onClick={save}>保存设置</button>
        </div>

        <div className="card">
          <div className="title">室内温湿度（Home Assistant）</div>
          <div className="muted small" style={{ marginBottom: 10 }}>
            记录萃取时自动查询当时家里的温度与湿度并保存；需米家温湿度计经蓝牙网关接入 HA。
          </div>
          <Field label="HA 地址" placeholder="http://192.168.1.x:8123" value={form.haUrl || ''} onChange={(v) => setForm({ ...form, haUrl: v })} />
          <div style={{ marginTop: 10 }}><Field label="长效访问令牌" placeholder="Bearer Token" value={form.haToken || ''} onChange={(v) => setForm({ ...form, haToken: v })} /></div>
          <div style={{ marginTop: 10 }}><Field label="温度实体 ID" placeholder="sensor.xxx_temperature" value={form.haTempEntity || ''} onChange={(v) => setForm({ ...form, haTempEntity: v })} /></div>
          <div style={{ marginTop: 10 }}><Field label="湿度实体 ID" placeholder="sensor.xxx_humidity" value={form.haHumidityEntity || ''} onChange={(v) => setForm({ ...form, haHumidityEntity: v })} /></div>
          <div className="row" style={{ gap: 10, marginTop: 16 }}>
            <button className="btn" style={{ flex: 1 }} onClick={save}>保存设置</button>
            <button className="btn btn-outline" style={{ flex: 1 }} onClick={testAmbient} disabled={busy}>{busy ? '测试中...' : '测试连接'}</button>
          </div>
          <div className="muted small" style={{ marginTop: 14 }}>
            每次拉取到的温湿度读数都会自动存到 NAS 的 coffee-ambient-readings.json，可随时下载备份或上传合并。
          </div>
          <div className="row" style={{ gap: 10, marginTop: 8 }}>
            <button className="btn btn-outline" style={{ flex: 1 }} onClick={doAmbientDownload}>下载读数记录</button>
            <label className="btn btn-outline" style={{ flex: 1, textAlign: 'center', display: 'block' }}>
              上传读数记录
              <input type="file" accept="application/json,.json" onChange={doAmbientUpload} style={{ display: 'none' }} />
            </label>
          </div>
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
