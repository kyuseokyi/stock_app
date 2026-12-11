import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { hasPermission } from '../lib/permissions'
import { MARKET_NAV } from '../lib/navPermissions'
import { useMeStore } from '../store/me'
import { useUiStore } from '../store/ui'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
    isActive ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-100'
  }`

function SidebarContent() {
  const closeSidebar = useUiStore((s) => s.closeSidebar)
  const user = useMeStore((s) => s.user)
  // 권한 없는 메뉴는 숨기고, 다 숨겨진 묶음은 제목까지 뺀다
  const groups = MARKET_NAV
    .map((g) => ({ ...g, items: g.items.filter((i) => hasPermission(user, ...i.perms)) }))
    .filter((g) => g.items.length > 0)
  return (
    <nav aria-label="주 메뉴" className="flex flex-col gap-6 p-4">
      {groups.map((group) => (
        <div key={group.title}>
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">{group.title}</p>
          <div className="flex flex-col gap-1">
            {group.items.map((item) => (
              <NavLink key={item.to} to={item.to} className={linkClass} onClick={closeSidebar}>
                <span>{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  )
}

export default function Sidebar() {
  const { sidebarOpen, closeSidebar } = useUiStore(useShallow((s) => ({ sidebarOpen: s.sidebarOpen, closeSidebar: s.closeSidebar })))

  // 드로어를 연 채 넓은 화면(lg)이 되면 닫는다 — 열린 채 남으면 넓은 화면에서도 스크롤 잠금이 걸린다
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const onChange = () => { if (mq.matches) closeSidebar() }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [closeSidebar])

  return (
    <>
      {/* 데스크톱: 스크롤해도 머리글(sticky, 약 57px) 아래에 고정. top-14(56px)는 머리글 아래로 살짝 겹쳐 틈이 안 생기게.
          메뉴가 화면보다 길면 메뉴 안에서만 스크롤 */}
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="sticky top-14 max-h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain">
          <SidebarContent />
        </div>
      </aside>
      <DialogPrimitive.Root open={sidebarOpen} onOpenChange={(o) => { if (!o) closeSidebar() }}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/40 lg:hidden" />
          <DialogPrimitive.Content asChild aria-describedby={undefined}>
            <aside className="fixed left-0 top-0 z-40 h-full w-64 border-r border-slate-200 bg-white shadow-xl lg:hidden">
              <DialogPrimitive.Title className="sr-only">메뉴</DialogPrimitive.Title>
              <SidebarContent />
            </aside>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  )
}
