import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { Empty, RoastBadge, optionLabel, optionPairs, fmtNum } from '../components'
import { imageUrl } from './Beans'
import { recordCost, money, recipeParamsOf } from '../cost'

function paramsOf(r) {
  const out = [
    ['粉量', `${fmtNum(r.doseGrams)}g`],
    ['研磨', r.grindSetting || '—'],
    ['时间', `${r.extractionSeconds}s`],
    ['出液', `${fmtNum(r.yieldGrams)}g`],
  ]
  if (r.doseGrams > 0) out.push(['粉液比', `1:${(r.yieldGrams / r.doseGrams).toFixed(2)}`])
  if (r.waterTemp != null) out.push(['水温', `${fmtNum(r.waterTemp)}℃`])
  if (r.basketType) out.push(['粉碗', r.basketType])
  if (r.preInfusionSeconds != null) out.push(['预浸', `${r.preInfusionSeconds}s`])
  if (r.pressure != null) out.push(['压力', `${fmtNum(r.pressure)}bar`])
  if (r.milkMl != null) out.push(['奶量', `${fmtNum(r.milkMl)}ml`])
  if (r.iceGrams != null) out.push(['冰量', `${fmtNum(r.iceGrams)}g`])
  if (r.syrup) out.push(['糖浆', r.syrup])
  if (r.totalMl != null) out.push(['总量', `${fmtNum(r.totalMl)}ml`])
  return out
}

export function ExtractionAdvicePage({ onUseRecipe = () => {} }) {
  const [beans, setBeans] = useState([])
  const [batches, setBatches] = useState([])
  const [records, setRecords] = useState([])
  const [ingredients, setIngredients] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    Promise.all([api.get('/api/beans'), api.get('/api/batches'), api.get('/api/records'), api.get('/api/ingredients')])
      .then(([b, ba, r, ing]) => {
        if (alive) { setBeans(b); setBatches(ba); setRecords(r); setIngredients(ing) }
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  const groups = useMemo(() => {
    const batchBean = Object.fromEntries(batches.map((b) => [b.id, b.beanId]))
    const availableBeanIds = new Set(batches.filter((b) => Number(b.remainingGrams) > 0.05).map((b) => b.beanId))
    const latest = {}
    const lastBrew = {}
    const lastBrewByDrink = {}
    records.forEach((r) => {
      const beanId = batchBean[r.batchId]
      if (!beanId) return
      const drink = r.drinkType || 'OTHER'
      if (!lastBrew[beanId] || r.timestamp > lastBrew[beanId]) lastBrew[beanId] = r.timestamp
      const dk = `${beanId}||${drink}`
      if (!lastBrewByDrink[dk] || r.timestamp > lastBrewByDrink[dk]) lastBrewByDrink[dk] = r.timestamp
      if (!r.favorite) return
      const prev = latest[dk]
      if (!prev || r.timestamp > prev.timestamp) latest[dk] = r
    })
    const drinkOrder = optionPairs('drinkType').map((o) => o.value)
    return beans
      .map((bean) => {
        const byDrink = {}
        Object.entries(latest).forEach(([key, r]) => {
          const [bid, drink] = key.split('||')
          if (Number(bid) === bean.id) byDrink[drink] = r
        })
        const drinks = Object.keys(byDrink).sort((a, b) => {
          const ta = lastBrewByDrink[`${bean.id}||${a}`] || 0
          const tb = lastBrewByDrink[`${bean.id}||${b}`] || 0
          if (ta !== tb) return tb - ta
          const ia = drinkOrder.indexOf(a), ib = drinkOrder.indexOf(b)
          return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
        })
        return { bean, drinks, byDrink }
      })
      .filter((g) => g.drinks.length > 0 && availableBeanIds.has(g.bean.id))
      .sort((a, b) => (lastBrew[b.bean.id] || 0) - (lastBrew[a.bean.id] || 0))
  }, [beans, batches, records])

  const ingredientMap = Object.fromEntries(ingredients.map((x) => [x.id, x]))

  if (loading) return <Empty text="加载中..." />
  if (groups.length === 0) return <Empty text="暂无可用豆子的收藏配方，去萃取记录里收藏喜欢的配方吧" />

  return (
    <>
      <div className="toolbar card">
        <div>
          <div className="bold">萃取建议</div>
          <div className="muted small">点击配方即可新增萃取记录 · 各饮品类型取最近一次收藏记录</div>
        </div>
      </div>
      <div className="advice-list">
        {groups.map(({ bean, drinks, byDrink }) => (
          <div className="card" key={bean.id}>
            <div className="row" style={{ gap: 10 }}>
              {bean.imagePath && <img className="advice-bean-img" src={imageUrl(bean.imagePath)} alt="" />}
              <div className="grow">
                <div className="row" style={{ gap: 8 }}>
                  <span className="bold" style={{ fontSize: 17 }}>{bean.name}</span>
                  <RoastBadge level={bean.roastLevel} />
                </div>
                <div className="muted small" style={{ marginTop: 4 }}>
                  {bean.roaster || '未填写'}
                  {!bean.isBlend && bean.processMethod ? ` · ${bean.processMethod}` : ''}
                  {bean.isBlend ? ' · 拼配' : ''}
                </div>
              </div>
            </div>
            {drinks.map((drink) => {
              const r = byDrink[drink]
              const cost = recordCost(r, batches.find((b) => b.id === r.batchId), ingredients.find((x) => x.id === r.ingredientId))
              return (
                <div className="favorite-recipe" key={drink} onClick={() => onUseRecipe(r.id)} style={{ cursor: 'pointer' }}>
                  <div className="row-between" style={{ marginBottom: 8 }}>
                    <span className="favorite-recipe-title">♥ {optionLabel('drinkType', drink)}</span>
                    <div className="row" style={{ gap: 8 }}>
                      <span className="muted small">{new Date(r.timestamp).toLocaleDateString('zh-CN')} 收藏</span>
                      <button className="btn btn-sm btn-outline" onClick={(e) => { e.stopPropagation(); onUseRecipe(r.id) }}>＋ 用此配方新增记录</button>
                    </div>
                  </div>
                  <div className="advice-grid">
                    {paramsOf(r).map(([label, value]) => (
                      <div className="advice-item" key={label}>
                        <div className="advice-value">{value}</div>
                        <div className="advice-label">{label}</div>
                      </div>
                    ))}
                  </div>
                  <div className="param-section-title">原料配比</div>
                  <div className="advice-grid" style={{ marginTop: 4 }}>
                    {recipeParamsOf(r, ingredientMap).map(([label, value], idx) => (
                      <div className="advice-item" key={`${label}-${idx}`}>
                        <div className="advice-value">{value}</div>
                        <div className="advice-label">{label}</div>
                      </div>
                    ))}
                  </div>
                  <div className="cost-row">
                    <span>本杯成本 <b>{money(cost.total)}</b></span>
                    <span className="muted small">豆子 {money(cost.bean)} + 原料 {money(cost.liquid)}{!cost.configured ? ' · 待填批次价格' : ''}</span>
                  </div>
                  {r.tastingNote && <div className="muted small" style={{ marginTop: 8 }}>品鉴笔记：{r.tastingNote}</div>}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )
}
