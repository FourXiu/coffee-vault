import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from './api'
import { setOptionCache } from './components'
import { RecordsPage } from './pages/Records'
import { RecordEditPage } from './pages/RecordEdit'
import { BeansPage } from './pages/Beans'
import { BeanDetailPage } from './pages/BeanDetail'
import { InventoryPage } from './pages/Inventory'
import { StatsPage } from './pages/Stats'
import { SettingsPage } from './pages/Settings'
import './styles.css'

function App() {
  const [route, setRoute] = useState({ name: 'records' })
  const [prevRoute, setPrevRoute] = useState(null)
  const [optionsVersion, setOptionsVersion] = useState(0)

  const reloadOptions = () => api.get('/api/options').then((list) => {
    setOptionCache(list)
    setOptionsVersion((v) => v + 1)
  })
  useEffect(() => { reloadOptions() }, [])

  const navigate = (name, params = {}) => {
    setPrevRoute(route)
    setRoute({ name, ...params })
  }
  const goTab = (name) => {
    setPrevRoute(null)
    setRoute({ name })
  }
  const back = () => setRoute(prevRoute || { name: 'records' })

  let page, title, showNav = true
  switch (route.name) {
    case 'recordEdit':
      page = <RecordEditPage recordId={route.recordId} batchId={route.batchId} onBack={back} />
      title = route.recordId ? '编辑萃取记录' : '新增萃取记录'
      showNav = false
      break
    case 'beanDetail':
      page = <BeanDetailPage beanId={route.beanId} onBack={back} onNewRecord={(batchId) => navigate('recordEdit', { batchId })} />
      title = '豆子详情'
      showNav = false
      break
    case 'beans':
      page = <BeansPage onBeanClick={(beanId) => navigate('beanDetail', { beanId })} />
      title = '豆子档案'
      break
    case 'inventory':
      page = <InventoryPage onOpenBean={(beanId) => navigate('beanDetail', { beanId })} />
      title = '可用豆子'
      break
    case 'stats':
      page = <StatsPage />
      title = '统计与回顾'
      break
    case 'settings':
      page = <SettingsPage onOptionsChanged={reloadOptions} />
      title = '设置'
      break
    default:
      page = <RecordsPage onNew={() => navigate('recordEdit')} onEdit={(id) => navigate('recordEdit', { recordId: id })} onSettings={() => navigate('settings')} />
      title = '萃取记录'
  }

  const recordsActive = route.name === 'records' || route.name === 'recordEdit'
  const beansActive = route.name === 'beans' || route.name === 'beanDetail'

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><span className="brand-icon">☕</span><span>Coffee Log</span></div>
        <nav>
          <button className={recordsActive ? 'active' : ''} onClick={() => goTab('records')}>
            <span className="nav-icon">☕</span>萃取记录
          </button>
          <button className={beansActive ? 'active' : ''} onClick={() => goTab('beans')}>
            <span className="nav-icon">🫘</span>豆子档案
          </button>
          <button className={route.name === 'inventory' ? 'active' : ''} onClick={() => goTab('inventory')}>
            <span className="nav-icon">🌱</span>可用豆子
          </button>
          <button className={route.name === 'stats' ? 'active' : ''} onClick={() => goTab('stats')}>
            <span className="nav-icon">📊</span>统计回顾
          </button>
          <button className={route.name === 'settings' ? 'active' : ''} onClick={() => goTab('settings')}>
            <span className="nav-icon">⚙</span>设置同步
          </button>
        </nav>
        <div className="sidebar-footer">本地优先 · NAS 同步<br />记录每一杯咖啡</div>
      </aside>

      <div className="app-main">
        <header className="app-header">
          {!showNav && <button onClick={back}>‹ 返回</button>}
          <h1>{title}</h1>
        </header>
        <main className="page"><div className="page-inner" key={optionsVersion}>{page}</div></main>
        {showNav && (
          <nav className="bottom-nav">
            <button className={recordsActive ? 'active' : ''}
              onClick={() => goTab('records')}><span className="nav-icon">☕</span>记录</button>
            <button className={beansActive ? 'active' : ''}
              onClick={() => goTab('beans')}><span className="nav-icon">🫘</span>豆子</button>
            <button className={route.name === 'inventory' ? 'active' : ''}
              onClick={() => goTab('inventory')}><span className="nav-icon">🌱</span>可用</button>
            <button className={route.name === 'stats' ? 'active' : ''}
              onClick={() => goTab('stats')}><span className="nav-icon">📊</span>统计</button>
          </nav>
        )}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
