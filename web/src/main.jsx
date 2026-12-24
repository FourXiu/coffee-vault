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
import { ExtractionAdvicePage } from './pages/ExtractionAdvice'
import './styles.css'

/** 统一导航图标：同一套 24x24 线性描边，颜色跟随 currentColor */
function NavIcon({ name }) {
  const p = {
    viewBox: '0 0 24 24', width: 20, height: 20,
    fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'
  }
  switch (name) {
    case 'records':
      return (
        <svg {...p}>
          <path d="M4.5 9.5h12v5.5a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1-4.5-4.5V9.5z" />
          <path d="M16.5 10.5h1.8a2.8 2.8 0 0 1 0 5.6h-1.8" />
          <path d="M8.5 3.5c0 1.3 1 1.6 1 2.9M12.5 3.5c0 1.3 1 1.6 1 2.9" />
        </svg>
      )
    case 'beans':
      return (
        <svg {...p}>
          <ellipse cx="12" cy="12" rx="6" ry="8" transform="rotate(-25 12 12)" />
          <path d="M12 5.2c-3 3.6 3 9.6 0 13.6" />
        </svg>
      )
    case 'inventory':
      return (
        <svg {...p}>
          <path d="M5 8.5h14l-1.1 11.5H6.1L5 8.5z" />
          <path d="M9 8.5V6a3 3 0 0 1 6 0v2.5" />
          <ellipse cx="12" cy="14.5" rx="2" ry="2.8" transform="rotate(-25 12 14.5)" />
        </svg>
      )
    case 'stats':
      return (
        <svg {...p}>
          <path d="M3.5 20h17" />
          <rect x="5" y="12" width="3.6" height="6" rx="1" />
          <rect x="10.2" y="8" width="3.6" height="10" rx="1" />
          <rect x="15.4" y="4.8" width="3.6" height="13.2" rx="1" />
        </svg>
      )
    case 'extractAdvice':
      return (
        <svg {...p}>
          <path d="M4.5 5.5h15v13h-15z" />
          <path d="M8 9.5h8M8 12.5h8M8 15.5h5" />
          <path d="M16.5 3.5v4" />
        </svg>
      )
    case 'settings':
      return (
        <svg {...p}>
          <path d="M4 7h16M4 12h16M4 17h16" />
          <circle cx="9" cy="7" r="2.1" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="2.1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="17" r="2.1" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'back':
      return (
        <svg {...p}>
          <path d="M14.5 5.5 8 12l6.5 6.5" />
        </svg>
      )
    default:
      return null
  }
}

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
      page = <RecordEditPage recordId={route.recordId} batchId={route.batchId} templateRecordId={route.templateRecordId} onBack={back} />
      title = route.recordId ? '编辑萃取记录' : '新增萃取记录'
      showNav = false
      break
    case 'beanDetail':
      page = <BeanDetailPage beanId={route.beanId} onBack={back} onNewRecord={(batchId) => navigate('recordEdit', { batchId })} />
      title = '豆子详情'
      showNav = false
      break
    case 'beans':
      page = <BeansPage
        onBeanClick={(beanId) => navigate('beanDetail', { beanId })}
        onShowRecords={(beanId) => navigate('records', { beanId })} />
      title = '豆子档案'
      break
    case 'inventory':
      page = <InventoryPage
        onOpenBean={(beanId) => navigate('beanDetail', { beanId })}
        onShowRecords={(beanId) => navigate('records', { beanId })} />
      title = '可用豆子'
      break
    case 'stats':
      page = <StatsPage />
      title = '统计与回顾'
      break
    case 'extractAdvice':
      page = <ExtractionAdvicePage onUseRecipe={(recordId) => navigate('recordEdit', { templateRecordId: recordId })} />
      title = '萃取建议'
      break
    case 'settings':
      page = <SettingsPage onOptionsChanged={reloadOptions} />
      title = '设置'
      break
    default:
      page = <RecordsPage beanId={route.beanId} onNew={() => navigate('recordEdit')} onEdit={(id) => navigate('recordEdit', { recordId: id })} onSettings={() => navigate('settings')} />
      title = '萃取记录'
  }

  // 二级页、设置页、以及从豆子卡片带筛选跳来的记录页，都给一个统一返回入口
  const showBack = !showNav || route.name === 'settings' || (route.name === 'records' && !!route.beanId)
  const recordsActive = route.name === 'records' || route.name === 'recordEdit'
  const beansActive = route.name === 'beans' || route.name === 'beanDetail'

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon" aria-hidden="true">
            <svg viewBox="0 0 48 48" width="26" height="26">
              <g transform="rotate(-22 24 24)">
                <ellipse cx="24" cy="24" rx="11" ry="15" fill="#FF6FA0" stroke="#7A4B36" strokeWidth="2" />
                <path d="M24 11 C18 19 30 29 24 37" fill="none" stroke="#FFE566" strokeWidth="2.6" strokeLinecap="round" />
              </g>
            </svg>
          </span>
          <span>CoffeeVault</span>
        </div>
        <nav>
          <button className={recordsActive ? 'active' : ''} onClick={() => goTab('records')}>
            <span className="nav-icon"><NavIcon name="records" /></span>萃取记录
          </button>
          <button className={route.name === 'extractAdvice' ? 'active' : ''} onClick={() => goTab('extractAdvice')}>
            <span className="nav-icon"><NavIcon name="extractAdvice" /></span>萃取建议
          </button>
          <button className={beansActive ? 'active' : ''} onClick={() => goTab('beans')}>
            <span className="nav-icon"><NavIcon name="beans" /></span>豆子档案
          </button>
          <button className={route.name === 'inventory' ? 'active' : ''} onClick={() => goTab('inventory')}>
            <span className="nav-icon"><NavIcon name="inventory" /></span>可用豆子
          </button>
          <button className={route.name === 'stats' ? 'active' : ''} onClick={() => goTab('stats')}>
            <span className="nav-icon"><NavIcon name="stats" /></span>统计回顾
          </button>
          <button className={route.name === 'settings' ? 'active' : ''} onClick={() => goTab('settings')}>
            <span className="nav-icon"><NavIcon name="settings" /></span>设置同步
          </button>
        </nav>
        <div className="sidebar-footer">本地优先 · NAS 同步<br />记录每一杯咖啡</div>
      </aside>

      <div className="app-main">
        <header className="app-header">
          {showBack && (
            <button className="back-btn" onClick={back} aria-label="返回">
              <span className="nav-icon"><NavIcon name="back" /></span>
              <span>返回</span>
            </button>
          )}
          <h1>{title}</h1>
        </header>
        <main className="page"><div className="page-inner" key={optionsVersion}>{page}</div></main>
        {showNav && (
          <nav className="bottom-nav">
            <button className={recordsActive ? 'active' : ''}
              onClick={() => goTab('records')}><span className="nav-icon"><NavIcon name="records" /></span>记录</button>
            <button className={beansActive ? 'active' : ''}
              onClick={() => goTab('beans')}><span className="nav-icon"><NavIcon name="beans" /></span>豆子</button>
            <button className={route.name === 'inventory' ? 'active' : ''}
              onClick={() => goTab('inventory')}><span className="nav-icon"><NavIcon name="inventory" /></span>可用</button>
            <button className={route.name === 'stats' ? 'active' : ''}
              onClick={() => goTab('stats')}><span className="nav-icon"><NavIcon name="stats" /></span>统计</button>
            <button className={route.name === 'extractAdvice' ? 'active' : ''}
              onClick={() => goTab('extractAdvice')}><span className="nav-icon"><NavIcon name="extractAdvice" /></span>萃取建议</button>
          </nav>
        )}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
