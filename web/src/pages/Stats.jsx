import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { StarDisplay, Empty } from '../components'
import { imageUrl } from './Beans'

export function StatsPage() {
  const [stats, setStats] = useState(null)
  const [tab, setTab] = useState(0)
  useEffect(() => { api.get('/api/stats').then(setStats) }, [])

  if (!stats) return <Empty text="加载中..." />
  if (stats.totalRecords === 0) return <Empty text="还没有萃取记录" />

  return (
    <>
      <div className="tabs">
        <button className={tab === 0 ? 'active' : ''} onClick={() => setTab(0)}>评分趋势</button>
        <button className={tab === 1 ? 'active' : ''} onClick={() => setTab(1)}>豆子表现</button>
        <button className={tab === 2 ? 'active' : ''} onClick={() => setTab(2)}>照片墙</button>
      </div>

      {tab === 0 && <div className="stats-grid">
        <div className="card">
          <div className="title">总评趋势（{stats.ratedRecords ?? stats.totalRecords} 次评分 / {stats.totalRecords} 次记录）</div>
          <TrendChart values={stats.trend} />
          {(!stats.trend || stats.trend.length === 0) && <div className="muted small">还没有带评分的记录，只有整体反馈的记录不参与评分统计</div>}
        </div>
        <div className="card">
          <div className="title">各维度平均</div>
          {Object.entries(stats.dims).map(([label, value]) => (
            <div className="stat-bar" key={label}>
              <span className="label">{label}</span>
              <span className="track"><span className={`fill ${label === '总评' ? 'main' : ''}`} style={{ width: `${(value / 5) * 100}%` }} /></span>
              <span className="small">{value.toFixed(1)}</span>
            </div>
          ))}
        </div>
      </div>}

      {tab === 1 && stats.beanStats.length === 0 && <Empty text="还没有可统计的豆子数据" />}
      {tab === 1 && <div className="bean-stats-grid">{stats.beanStats.map((s) => (
        <div key={s.beanId} className="card">
          <div className="row-between">
            <span className="bold">{s.beanName}</span>
            <span className="muted small">{s.count} 次</span>
          </div>
          <div className="row" style={{ margin: '6px 0' }}><StarDisplay value={s.avgOverall} size={14} /><span className="muted small">{s.avgOverall}</span></div>
          {[['酸质', s.avgAcidity], ['甜度', s.avgSweetness], ['苦度', s.avgBitterness], ['醇厚', s.avgBody], ['香气', s.avgAroma]].map(([l, v]) => (
            <div className="stat-bar" key={l}>
              <span className="label">{l}</span>
              <span className="track"><span className="fill" style={{ width: `${(v / 5) * 100}%` }} /></span>
              <span className="small">{v}</span>
            </div>
          ))}
        </div>
      ))}</div>}

      {tab === 2 && (stats.photoUrls.length === 0 ? <Empty text="还没有照片" /> :
        <div className="photo-grid">{stats.photoUrls.map((p, i) => <img key={i} src={imageUrl(p)} alt="" />)}</div>
      )}
    </>
  )
}

function TrendChart({ values }) {
  if (!values.length) return null
  const w = 600, h = 180, pad = 20
  const step = values.length > 1 ? (w - 2 * pad) / (values.length - 1) : 0
  const pts = values.map((v, i) => [pad + i * step, h - pad - (v / 5) * (h - 2 * pad)])
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 180, background: 'rgba(255,111,160,.08)', borderRadius: 8 }}>
      {pts.length > 1 && <path d={path} fill="none" stroke="#FF6FA0" strokeWidth="2.5" />}
      {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="4" fill="#FFE566" stroke="#7A4B36" strokeWidth="1" />)}
    </svg>
  )
}
