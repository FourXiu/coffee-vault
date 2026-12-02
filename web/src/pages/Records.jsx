import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { StarDisplay, RoastBadge, optionLabel, optionPairs } from '../components'

function extractionParams(r) {
  const out = [
    ['粉量', `${r.doseGrams}g`],
    ['研磨', r.grindSetting || '—'],
    ['时间', `${r.extractionSeconds}s`],
    ['出液', `${r.yieldGrams}g`],
  ]
  if (r.basketType) out.push(['粉碗', r.basketType])
  if (r.waterTemp != null) out.push(['水温', `${r.waterTemp}℃`])
  if (r.preInfusionSeconds != null) out.push(['预浸', `${r.preInfusionSeconds}s`])
  if (r.pressure != null) out.push(['压力', `${r.pressure}bar`])
  if (r.espressoShots !== 1) {
    out.push(['份数', `${r.espressoShots}`])
    out.push(['浓缩用量', `${(r.yieldGrams * r.espressoShots).toFixed(0)}g`])
  }
  if (r.waterMl != null) out.push(['水量', `${r.waterMl}ml`])
  if (r.milkMl != null) out.push(['奶量', `${r.milkMl}ml`])
  if (r.iceGrams != null) out.push(['冰量', `${r.iceGrams}g`])
  if (r.syrup) out.push(['糖浆', r.syrup])
  if (r.totalMl != null) out.push(['总量', `${r.totalMl}ml`])
  if (r.doseGrams > 0) out.push(['粉液比', `1:${(r.yieldGrams / r.doseGrams).toFixed(1)}`])
  return out
}

export function RecordsPage({ onNew, onEdit, onSettings }) {
  const [records, setRecords] = useState([])
  const [beans, setBeans] = useState([])
  const [batches, setBatches] = useState([])
  const [filterBean, setFilterBean] = useState(0)
  const [filterDrink, setFilterDrink] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [search, setSearch] = useState('')

  const load = async () => {
    const [r, b, ba] = await Promise.all([api.get('/api/records'), api.get('/api/beans'), api.get('/api/batches')])
    setRecords(r); setBeans(b); setBatches(ba)
  }
  useEffect(() => { load() }, [])

  const batchMap = Object.fromEntries(batches.map((b) => [b.id, b]))
  const beanMap = Object.fromEntries(beans.map((b) => [b.id, b]))
  const filtered = records.filter((r) => {
    const batch = batchMap[r.batchId]
    return (filterBean === 0 || batch?.beanId === filterBean) &&
      (!filterDrink || r.drinkType === filterDrink) &&
      (!favoritesOnly || r.favorite) &&
      (!search || ((r.tastingNote || '') + ' ' + (r.customIngredients || '')).toLowerCase().includes(search.toLowerCase()))
  })

  const toggleFavorite = async (e, r) => {
    e.stopPropagation()
    await api.post(`/api/records/${r.id}/favorite`, { favorite: !r.favorite })
    load()
  }

  return (
    <>
      <div className="toolbar card">
        <input className="grow" placeholder="搜索风味备注" value={search} onChange={(e) => setSearch(e.target.value)}
          style={{ padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 8 }} />
        <button className="btn btn-sm" onClick={() => setFavoritesOnly(!favoritesOnly)}>{favoritesOnly ? '全部' : '收藏'}</button>
        <button className="btn btn-sm btn-outline" onClick={onSettings}>设置</button>
      </div>
      <div className="chips">
        <button className={`chip ${filterBean === 0 ? 'active' : ''}`} onClick={() => setFilterBean(0)}>全部豆子</button>
        {beans.map((b) => <button key={b.id} className={`chip ${filterBean === b.id ? 'active' : ''}`} onClick={() => setFilterBean(b.id)}>{b.name}</button>)}
      </div>
      <div className="chips">
        <button className={`chip ${!filterDrink ? 'active' : ''}`} onClick={() => setFilterDrink('')}>全部类型</button>
        {optionPairs('drinkType').map(({ value, label }) => <button key={value} className={`chip ${filterDrink === value ? 'active' : ''}`} onClick={() => setFilterDrink(value)}>{label}</button>)}
      </div>
      <div className="record-list">
        {filtered.length === 0 ? <div className="empty">还没有萃取记录</div> : filtered.map((r) => (
          <div key={r.id} className="card clickable" onClick={() => onEdit(r.id)}>
            <div className="row-between">
              <span className="row" style={{ gap: 8 }}>
                <span className="bold" style={{ color: 'var(--primary)' }}>{r.beanName}</span>
                <RoastBadge level={r.beanRoastLevel} />
              </span>
              <span className="muted small">{new Date(r.timestamp).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div className="muted" style={{ margin: '6px 0' }}>
              {optionLabel('drinkType', r.drinkType)} · 烘焙后 {r.agingDays} 天
            </div>
            <div className="param-grid">
              {extractionParams(r).map(([label, value]) => (
                <div className="param-item" key={label}>
                  <span className="param-label">{label}</span>
                  <span className="param-value">{value}</span>
                </div>
              ))}
            </div>
            {!!r.hasRatings && (
              <div className="rating-grid">
                {[['酸质', 'acidity'], ['甜度', 'sweetness'], ['苦度', 'bitterness'], ['醇厚度', 'body'], ['香味强度', 'aroma']].map(([label, key]) => (
                  <div className="rating-item" key={key}>
                    <span className="rating-label">{label}</span>
                    <StarDisplay value={r[key]} size={12} />
                    <span className="rating-value">{r[key]}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="overall-row">
              {r.hasRatings ? <>
                <span className="overall-label">总评</span>
                <StarDisplay value={r.overall} size={18} />
                <span className="overall-value">{r.overall}</span>
              </> : <span className="small" style={{ color: 'var(--primary)' }}>仅整体反馈</span>}
              <span className="grow" />
              <span className="heart-btn" onClick={(e) => toggleFavorite(e, r)}
                title={r.favorite ? '取消收藏' : '收藏'}
                style={{ color: r.favorite ? '#E53935' : '#DDD' }}>{r.favorite ? '♥' : '♡'}</span>
            </div>
            {r.customIngredients && <div className="muted small" style={{ marginTop: 4 }}>配方：{r.customIngredients}</div>}
            {r.tastingNote && <div className="muted small" style={{ marginTop: 4 }}>{r.tastingNote}</div>}
          </div>
        ))}
      </div>
      <button className="fab" onClick={onNew}>＋</button>
    </>
  )
}
