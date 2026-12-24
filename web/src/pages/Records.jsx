import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api'
import { StarDisplay, RoastBadge, optionLabel, optionPairs, fmtNum } from '../components'
import { recordCost, money, recipeParamsOf } from '../cost'

function FoldableChips({ allLabel, allActive, onAll, items, selectedKey }) {
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [rowHeight, setRowHeight] = useState(30)
  const innerRef = useRef(null)

  useLayoutEffect(() => {
    const el = innerRef.current
    if (!el) return
    const measure = () => {
      const chip = el.querySelector('.chip')
      const h = chip ? chip.getBoundingClientRect().height : 30
      setRowHeight(h)
      setOverflow(el.scrollHeight > h + 4)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [items.length, expanded])

  useEffect(() => {
    if (!selectedKey) return
    const el = innerRef.current
    const target = el?.querySelector('[data-selected="1"]')
    const first = el?.querySelector('.chip')
    if (target && first && target.offsetTop > first.offsetTop + 4) setExpanded(true)
  }, [selectedKey])

  return (
    <div className="filter-chips">
      <div ref={innerRef} className="chips" style={expanded ? undefined : { maxHeight: rowHeight, overflow: 'hidden' }}>
        <button className={`chip ${allActive ? 'active' : ''}`} onClick={onAll}>{allLabel}</button>
        {items.map((it) => (
          <button key={it.key} data-selected={it.active ? '1' : undefined}
            className={`chip ${it.active ? 'active' : ''}`} onClick={it.onClick}>{it.label}</button>
        ))}
      </div>
      {overflow && <button className="filter-more" onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起 ▲' : '展开更多 ▼'}
      </button>}
    </div>
  )
}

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
  if (r.waterMl != null) out.push(['水量', `${r.waterMl}ml`])
  if (r.isColdWater) out.push(['冷水', '是'])
  if (r.milkMl != null) out.push(['奶量', `${r.milkMl}ml`])
  if (r.iceGrams != null) out.push(['冰量', `${r.iceGrams}g`])
  if (r.syrup) out.push(['糖浆', r.syrup])
  if (r.totalMl != null) out.push(['总量', `${r.totalMl}ml`])
  if (r.doseGrams > 0) out.push(['粉液比', `1:${(r.yieldGrams / r.doseGrams).toFixed(1)}`])
  return out
}

export function RecordsPage({ onNew, onEdit, onSettings, beanId }) {
  const [records, setRecords] = useState([])
  const [beans, setBeans] = useState([])
  const [batches, setBatches] = useState([])
  const [ingredients, setIngredients] = useState([])
  const [filterBean, setFilterBean] = useState(0)
  const [filterDrink, setFilterDrink] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [search, setSearch] = useState('')

  const load = async () => {
    const [r, b, ba, ing] = await Promise.all([api.get('/api/records'), api.get('/api/beans'), api.get('/api/batches'), api.get('/api/ingredients')])
    setRecords(r); setBeans(b); setBatches(ba); setIngredients(ing)
  }
  useEffect(() => { load() }, [])
  // 从豆子档案 / 可用豆子跳转过来时，按 beanId 自动筛选
  useEffect(() => { if (beanId) setFilterBean(beanId) }, [beanId])

  const batchMap = Object.fromEntries(batches.map((b) => [b.id, b]))
  const beanMap = Object.fromEntries(beans.map((b) => [b.id, b]))
  const ingredientMap = Object.fromEntries(ingredients.map((i) => [i.id, i]))
  const nameCounts = beans.reduce((m, b) => { m[b.name] = (m[b.name] || 0) + 1; return m }, {})
  // 豆子按最近一次萃取时间倒序
  const lastBrew = {}
  records.forEach((r) => {
    const beanId = batchMap[r.batchId]?.beanId
    if (beanId && (!lastBrew[beanId] || r.timestamp > lastBrew[beanId])) lastBrew[beanId] = r.timestamp
  })
  const sortedBeans = beans.filter((b) => lastBrew[b.id])
    .sort((a, b) => lastBrew[b.id] - lastBrew[a.id] || b.createdAt - a.createdAt)
  // 饮品类型按使用频次降序，仅保留有记录的
  const drinkCounts = records.reduce((m, r) => { const k = r.drinkType || 'OTHER'; m[k] = (m[k] || 0) + 1; return m }, {})
  const sortedDrinks = optionPairs('drinkType').filter((o) => drinkCounts[o.value])
    .sort((a, b) => drinkCounts[b.value] - drinkCounts[a.value])
  const activeFilters = (filterBean ? 1 : 0) + (filterDrink ? 1 : 0)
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
        <input className="grow search-input" placeholder="搜索风味备注" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn btn-sm" onClick={() => setFavoritesOnly(!favoritesOnly)}>{favoritesOnly ? '全部' : '收藏'}</button>
        <button className="btn btn-sm btn-outline" onClick={onSettings}>设置</button>
      </div>
      <div className="filter-panel card">
        <div className="filter-row">
          <span className="filter-label">豆子</span>
          <FoldableChips allLabel="全部豆子" allActive={filterBean === 0} onAll={() => setFilterBean(0)}
            selectedKey={filterBean}
            items={sortedBeans.map((b) => ({
              key: b.id, active: filterBean === b.id,
              label: b.name + (nameCounts[b.name] > 1 ? ` · ${optionLabel('roastLevel', b.roastLevel)}` : ''),
              onClick: () => setFilterBean(b.id),
            }))} />
        </div>
        <div className="filter-row">
          <span className="filter-label">饮品类型</span>
          <FoldableChips allLabel="全部类型" allActive={!filterDrink} onAll={() => setFilterDrink('')}
            selectedKey={filterDrink}
            items={sortedDrinks.map(({ value, label }) => ({
              key: value, active: filterDrink === value, label, onClick: () => setFilterDrink(value),
            }))} />
        </div>
        {activeFilters > 0 && <button className="btn btn-sm btn-outline" onClick={() => { setFilterBean(0); setFilterDrink('') }}>清除筛选</button>}
      </div>
      <div className="record-list">
        {filtered.length === 0 ? <div className="empty">还没有萃取记录</div> : filtered.map((r) => {
          const cost = recordCost(r, batchMap[r.batchId], ingredients.find((x) => x.id === r.ingredientId))
          const recipeParams = recipeParamsOf(r, ingredientMap)
          return (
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
              {(r.ambientTemp != null || r.ambientHumidity != null) && (
                <> · {[r.ambientTemp != null ? `${r.ambientTemp}℃` : '', r.ambientHumidity != null ? `${r.ambientHumidity}%` : ''].filter(Boolean).join(' ')}</>
              )}
            </div>
            <div className="param-grid">
              {extractionParams(r).map(([label, value]) => (
                <div className="param-item" key={label}>
                  <span className="param-label">{label}</span>
                  <span className="param-value">{value}</span>
                </div>
              ))}
            </div>
            <div className="param-section-title">原料配比</div>
            <div className="param-grid" style={{ marginTop: 4 }}>
              {recipeParams.map(([label, value], idx) => (
                <div className="param-item" key={`${label}-${idx}`}>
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
                style={{ color: r.favorite ? '#E8457E' : '#FFC2D8' }}>{r.favorite ? '♥' : '♡'}</span>
            </div>
            <div className="cost-row">
              <span>本杯成本 <b>{money(cost.total)}</b></span>
              <span className="muted small">豆子 {money(cost.bean)} + 原料 {money(cost.liquid)}{!cost.configured ? ' · 待填批次价格' : ''}</span>
            </div>
            {r.customIngredients && <div className="muted small" style={{ marginTop: 4 }}>配方：{r.customIngredients}</div>}
            {r.tastingNote && <div className="muted small" style={{ marginTop: 4 }}>{r.tastingNote}</div>}
          </div>
          )
        })}
      </div>
      <button className="fab" onClick={onNew}>＋</button>
    </>
  )
}
