import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { Empty, RoastBadge, optionLabel, daysBetween } from '../components'
import { imageUrl } from './Beans'

function ratioLevel(ratio) {
  if (ratio >= 60) return 'high'
  if (ratio >= 25) return 'mid'
  return 'low'
}

export function InventoryPage({ onOpenBean }) {
  const [beans, setBeans] = useState([])
  const [batches, setBatches] = useState([])
  const [infos, setInfos] = useState({})
  const [showFinished, setShowFinished] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const [beanList, batchList] = await Promise.all([
          api.get('/api/beans'), api.get('/api/batches'),
        ])
        const nextInfos = {}
        await Promise.all(batchList.map(async (batch) => {
          try {
            nextInfos[batch.id] = await api.get(`/api/batches/${batch.id}/info`)
          } catch (err) {
            nextInfos[batch.id] = {}
          }
        }))
        if (alive) {
          setBeans(beanList)
          setBatches(batchList)
          setInfos(nextInfos)
        }
      } finally {
        if (alive) setLoading(false)
      }
    }
    load()
    return () => { alive = false }
  }, [])

  const items = useMemo(() => {
    const beanMap = Object.fromEntries(beans.map((b) => [b.id, b]))
    const grouped = new Map()
    batches.forEach((batch) => {
      if (!showFinished && batch.remainingGrams <= 0.05) return
      const bean = beanMap[batch.beanId]
      if (!bean) return
      if (!grouped.has(bean.id)) {
        grouped.set(bean.id, { bean, batches: [], remaining: 0, initial: 0 })
      }
      const entry = grouped.get(bean.id)
      entry.batches.push(batch)
      entry.remaining += Number(batch.remainingGrams || 0)
      entry.initial += Number(batch.initialGrams || 0)
    })
    return Array.from(grouped.values())
      .map((entry) => ({
        ...entry,
        ratio: entry.initial > 0 ? Math.min(100, (entry.remaining / entry.initial) * 100) : 0,
      }))
      .sort((a, b) => b.bean.createdAt - a.bean.createdAt)
  }, [beans, batches, showFinished])

  if (loading) return <Empty text="加载中..." />

  return (
    <>
      <div className="toolbar card">
        <div>
          <div className="bold">当前可用豆子</div>
          <div className="muted small">按批次剩余克数统计，比例 = 剩余克数 / 初始克数</div>
        </div>
        <span className="grow" />
        <label className="row small" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={showFinished} onChange={(e) => setShowFinished(e.target.checked)} />
          显示已喝完
        </label>
      </div>

      {items.length === 0 ? (
        <Empty text="暂无可用豆子" />
      ) : (
        <div className="inventory-grid">
          {items.map(({ bean, batches: beanBatches, remaining, initial, ratio }) => {
            const level = ratioLevel(ratio)
            return (
              <div key={bean.id} className="card inventory-card" onClick={() => onOpenBean?.(bean.id)}>
                {bean.imagePath && <img className="bean-img" src={imageUrl(bean.imagePath)} alt="" />}
                <div className="row-between">
                  <div>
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
                  <span className={`ratio-badge ${level}`}>{Math.round(ratio)}%</span>
                </div>

                <div className="ratio-bar">
                  <div className={`ratio-fill ${level}`} style={{ width: `${ratio}%` }} />
                </div>
                <div className="row-between muted small" style={{ marginTop: 6 }}>
                  <span>剩余 {remaining.toFixed(1)}g / {initial.toFixed(0)}g</span>
                  <span>{beanBatches.length} 个批次</span>
                </div>

                {!!bean.isBlend && (bean.components || []).length > 0 && (
                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                    <div className="bold small" style={{ marginBottom: 4 }}>组成豆</div>
                    {bean.components.map((c, i) => (
                      <div key={c.id || i} className="muted small">
                        · {[c.origin, c.varietal, c.processMethod, optionLabel('roastLevel', c.roastLevel)].filter(Boolean).join(' · ')}
                      </div>
                    ))}
                  </div>
                )}

                <div className="batch-lines">
                  {beanBatches.map((batch) => {
                    const info = infos[batch.id] || {}
                    const isFinished = info.isFinished ?? batch.remainingGrams <= 0.05
                    const restDays = isFinished ? 0 : (bean.recommendedRestDays || 0)
                    const age = info.ageDays ?? daysBetween(batch.roastDate)
                    const restDone = restDays > 0 && age >= restDays
                    return (
                      <div key={batch.id}>
                        <div className="batch-line">
                          <span>{new Date(batch.roastDate).toLocaleDateString('zh-CN')}</span>
                          {batch.purchaseChannel && <span className="muted small">{batch.purchaseChannel}</span>}
                        </div>
                        {restDays > 0 && <div className="rest-block">
                          {!restDone && <div className="rest-bar">
                            <div className="rest-fill" style={{ width: `${Math.min(100, age / restDays * 100)}%` }} />
                          </div>}
                          <div className="small rest-text">
                            养豆 {age} 天{restDone ? '' : ` · 剩余 ${Math.max(0, restDays - age)} 天`}
                          </div>
                        </div>}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
