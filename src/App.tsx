import { lazy, Suspense } from 'react'
import { createHashRouter, NavLink, Outlet, RouterProvider, ScrollRestoration, useLocation } from 'react-router'
import { cx } from './components/ui'
import { SampleBanner } from './components/SampleData'
import Today from './screens/Today'
import SessionScreen from './screens/Session'
import History from './screens/History'
import Program from './screens/Program'
import ExerciseEdit from './screens/ExerciseEdit'

// Chart-heavy and rarely-used screens load on demand (all are precached for offline use).
const Progress = lazy(() => import('./screens/Progress'))
const ExerciseDetail = lazy(() => import('./screens/ExerciseDetail'))
const Bodyweight = lazy(() => import('./screens/Bodyweight'))
const SettingsScreen = lazy(() => import('./screens/Settings'))

const TABS = [
  { to: '/', label: 'Today', icon: '●' },
  { to: '/history', label: 'History', icon: '☰' },
  { to: '/progress', label: 'Progress', icon: '↗' },
  { to: '/body', label: 'Body', icon: '⚖' },
  { to: '/program', label: 'Program', icon: '✎' },
]

function Layout() {
  const { pathname } = useLocation()
  const hideTabs = pathname.startsWith('/session/') || pathname.endsWith('/edit') || pathname === '/exercise/new'
  return (
    <>
      <ScrollRestoration />
      <Suspense fallback={<div className="min-h-dvh" />}>
        <Outlet />
      </Suspense>
      {!hideTabs && (
        <nav className="pb-safe vv-pin fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 backdrop-blur">
          <SampleBanner />
          <div className="mx-auto flex max-w-xl">
            {TABS.map((t) => (
              <NavLink
                key={t.to}
                to={t.to}
                end={t.to === '/'}
                className={({ isActive }) =>
                  cx('flex flex-1 flex-col items-center gap-0.5 pb-1 pt-2 text-[11px] font-medium', isActive ? 'text-accent' : 'text-muted')
                }
              >
                <span className="text-lg leading-none">{t.icon}</span>
                {t.label}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </>
  )
}

const router = createHashRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Today /> },
      { path: '/session/:id', element: <SessionScreen /> },
      { path: '/history', element: <History /> },
      { path: '/progress', element: <Progress /> },
      { path: '/exercise/new', element: <ExerciseEdit /> },
      { path: '/exercise/:id', element: <ExerciseDetail /> },
      { path: '/exercise/:id/edit', element: <ExerciseEdit /> },
      { path: '/body', element: <Bodyweight /> },
      { path: '/program', element: <Program /> },
      { path: '/settings', element: <SettingsScreen /> },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
