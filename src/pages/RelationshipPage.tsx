import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowUpRight,
  ChevronLeft,
  CircleDollarSign,
  ClipboardList,
  Clock3,
  ContactRound,
  Download,
  Plus,
  Save,
  Search,
  Sparkles,
  Truck,
  Users,
  Award,
  CheckCircle2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'
import { createStaffAccount, deleteStaffAccount, loadState, updateStaffAccount, updateState } from '../services/storage'
import { exportCsv } from '../utils/exportCsv'

function canAdministerStaff(role?: string) {
  return role === 'Owner' || role === 'Super Admin' || role === 'Administrator'
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase() || '').join('') || 'CR'
}

export default function RelationshipPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const { purchaseId, supplierId, customerId, staffId } = useParams()
  const [state, setState] = useState(loadState)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('All statuses')

  const mode = location.pathname.includes('/purchases')
    ? 'purchases'
    : location.pathname.includes('/suppliers')
      ? 'suppliers'
      : location.pathname.includes('/customers')
        ? 'customers'
        : 'staff'

  const meta = {
    purchases: {
      title: 'Purchase orders',
      eyebrow: 'Procurement',
      heroClass: 'is-amber',
      headline: 'Supplier orders & deliveries',
      desc: 'Track incoming stock orders, supplier balances, and expected delivery dates.',
      addLabel: 'Add purchase',
      icon: ClipboardList,
    },
    suppliers: {
      title: 'Suppliers',
      eyebrow: 'Partner network',
      heroClass: 'is-sky',
      headline: 'Trusted beauty distributors',
      desc: 'Manage vendor contacts, payment terms, and outstanding payables.',
      addLabel: 'Add supplier',
      icon: Truck,
    },
    customers: {
      title: 'Customers',
      eyebrow: 'Clientele',
      heroClass: 'is-rose',
      headline: 'Loyal shoppers & preferences',
      desc: 'Keep track of repeat buyers, loyalty tiers, and beauty preferences.',
      addLabel: 'Add customer',
      icon: Users,
    },
    staff: {
      title: 'Staff',
      eyebrow: 'Store team',
      heroClass: '',
      headline: 'Cashiers & beauty consultants',
      desc: 'View team roles, store assignments, and sales activity across CR Cosmetics.',
      addLabel: 'Add team member',
      icon: ContactRound,
    },
  }[mode]

  const isNew = location.pathname.endsWith('/new')
  const canManageStaff = canAdministerStaff(state.user?.role)
  if (isNew) return <CreateForm mode={mode} canManageStaff={canManageStaff} onSaved={() => setState(loadState())} />
  const detailId = purchaseId || supplierId || customerId || staffId
  if (detailId) {
    return (
      <RelationshipDetail
        mode={mode}
        id={detailId}
        state={state}
        canManageStaff={canManageStaff}
        onUpdated={() => setState(loadState())}
        onBack={() => navigate(`/app/${mode}`)}
      />
    )
  }

  const staffRows = state.staff.map((member) => [member.name, member.role, member.email, member.store, String(member.sales), member.status])

  const headers = {
    purchases: ['PO number', 'Supplier', 'Created', 'Delivery', 'Total', 'Paid', 'Status'],
    suppliers: ['Supplier', 'Contact', 'Phone', 'Terms', 'Outstanding'],
    customers: ['Customer', 'Phone', 'Loyalty', 'Purchases', 'Last purchase', 'Preference'],
    staff: ['Name', 'Role', 'Email', 'Store', 'Sales', 'Status'],
  }[mode]

  const data =
    mode === 'purchases'
      ? state.purchaseOrders.map((x) => [x.number, x.supplier, x.createdAt, x.deliveryAt, `GH₵ ${x.total.toLocaleString()}`, `GH₵ ${x.paid.toLocaleString()}`, x.status])
      : mode === 'suppliers'
        ? state.suppliers.map((x) => [x.name, x.contact, x.phone, x.terms, `GH₵ ${x.outstanding.toLocaleString()}`])
        : mode === 'customers'
          ? state.customers.map((x) => [x.name, x.phone, x.loyalty, `GH₵ ${x.purchases.toLocaleString()}`, x.lastPurchase, x.preference])
          : staffRows

  const filteredRows = data
    .map((cells, index) => ({ cells, index }))
    .filter(({ cells: r }) => {
      const matchesQuery = r.join(' ').toLowerCase().includes(query.toLowerCase())
      const matchesStatus = statusFilter === 'All statuses' || r.some((cell) => String(cell).toLowerCase() === statusFilter.toLowerCase())
      return matchesQuery && matchesStatus
    })
  const filtered = filteredRows.map(({ cells }) => cells)

  const statusOptions =
    mode === 'purchases'
      ? ['All statuses', 'Received', 'Partially received', 'Submitted', 'Draft']
      : mode === 'customers'
        ? ['All statuses', 'Gold', 'Silver', 'None']
        : mode === 'staff'
          ? ['All statuses', 'Active', 'Inactive']
          : ['All statuses']

  const renderBadge = (val: string) => {
    const v = val.toLowerCase()
    if (v === 'received' || v === 'active') return <span className="u-badge green">{val}</span>
    if (v === 'gold') return <span className="u-badge amber">{val}</span>
    if (v === 'silver') return <span className="u-badge sky">{val}</span>
    if (v.includes('submitted') || v.includes('partial')) return <span className="u-badge amber">{val}</span>
    if (v === 'draft' || v === 'none' || v === 'inactive') return <span className="u-badge neutral">{val}</span>
    return val
  }

  const metrics = (() => {
    if (mode === 'purchases') {
      const total = state.purchaseOrders.reduce((s, p) => s + p.total, 0)
      const paid = state.purchaseOrders.reduce((s, p) => s + p.paid, 0)
      const open = state.purchaseOrders.filter((p) => p.status !== 'Received').length
      return [
        { label: 'Total orders', value: String(state.purchaseOrders.length), foot: 'Purchase history', tone: 'tone-lilac', icon: ClipboardList },
        { label: 'Order value', value: `GH₵ ${total.toLocaleString()}`, foot: 'All active POs', tone: 'tone-sky', icon: CircleDollarSign },
        { label: 'Amount paid', value: `GH₵ ${paid.toLocaleString()}`, foot: 'Settled balances', tone: 'tone-sage', icon: CheckCircle2 },
        { label: 'Awaiting delivery', value: String(open), foot: 'Pending receipt', tone: 'tone-amber', icon: Clock3, warn: open > 0 },
      ]
    }
    if (mode === 'suppliers') {
      const owed = state.suppliers.reduce((s, x) => s + x.outstanding, 0)
      return [
        { label: 'Active suppliers', value: String(state.suppliers.length), foot: 'Verified vendors', tone: 'tone-sky', icon: Truck },
        { label: 'Outstanding balance', value: `GH₵ ${owed.toLocaleString()}`, foot: 'Current payables', tone: 'tone-amber', icon: CircleDollarSign, warn: owed > 0 },
        { label: 'Standard terms', value: 'Net 30', foot: 'Most common', tone: 'tone-lilac', icon: Clock3 },
        { label: 'Zero balance', value: String(state.suppliers.filter((x) => x.outstanding === 0).length), foot: 'Fully settled', tone: 'tone-sage', icon: CheckCircle2 },
      ]
    }
    if (mode === 'customers') {
      const lifetime = state.customers.reduce((s, c) => s + c.purchases, 0)
      const gold = state.customers.filter((c) => c.loyalty === 'Gold').length
      return [
        { label: 'Total customers', value: String(state.customers.length), foot: 'Registered shoppers', tone: 'tone-rose', icon: Users },
        { label: 'Gold members', value: String(gold), foot: 'Top loyalty tier', tone: 'tone-amber', icon: Award },
        { label: 'Lifetime spend', value: `GH₵ ${lifetime.toLocaleString()}`, foot: 'Combined value', tone: 'tone-lilac', icon: CircleDollarSign },
        { label: 'Average spend', value: `GH₵ ${state.customers.length ? Math.round(lifetime / state.customers.length).toLocaleString() : 0}`, foot: 'Per customer', tone: 'tone-sage', icon: CheckCircle2 },
      ]
    }
    const activeStaff = state.staff.filter((member) => member.status === 'Active')
    const combinedSales = state.staff.reduce((sum, member) => sum + member.sales, 0)
    return [
      { label: 'Team members', value: String(state.staff.length), foot: 'Live admin accounts', tone: 'tone-lilac', icon: ContactRound },
      { label: 'Active accounts', value: String(activeStaff.length), foot: 'Front desk staff', tone: 'tone-sky', icon: Users },
      { label: 'Combined sales', value: String(combinedSales), foot: 'Recorded checkouts', tone: 'tone-sage', icon: CheckCircle2 },
      { label: 'Active status', value: state.staff.length ? `${Math.round((activeStaff.length / state.staff.length) * 100)}%` : '0%', foot: 'Ready for shift', tone: 'tone-amber', icon: Award },
    ]
  })()

  return (
    <div className="u-page">
      <section className={`u-hero ${meta.heroClass}`}>
        <div className="u-hero-body">
          <span className="u-eyebrow"><Sparkles size={12} /> {meta.eyebrow}</span>
          <h2>{meta.headline}</h2>
          <p>{meta.desc}</p>
        </div>
        <div className="u-hero-actions">
          <button
            type="button"
            className="u-btn u-btn-glass"
            onClick={() => exportCsv(`cr-cosmetics-${mode}`, headers, filtered)}
          >
            <Download size={15} /> Export
          </button>
          {!(mode === 'staff' && !canManageStaff) && (
            <button type="button" className="u-btn u-btn-primary" onClick={() => navigate(`/app/${mode}/new`)}>
              <Plus size={15} /> {meta.addLabel}
            </button>
          )}
        </div>
      </section>

      <section className="u-metrics">
        {metrics.map((m) => {
          const Icon = m.icon
          return (
            <article key={m.label} className={`u-metric ${m.tone}`}>
              <span className="u-metric-icon"><Icon size={19} /></span>
              <small>{m.label}</small>
              <strong>{m.value}</strong>
              <span className={`u-metric-foot ${m.warn ? 'warn' : 'neutral'}`}>{m.foot}</span>
            </article>
          )
        })}
      </section>

      <div className="u-filter-bar">
        <label className="u-filter-search">
          <Search size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${meta.title.toLowerCase()}...`} />
        </label>
        <select className="u-select" aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          {statusOptions.map((opt) => (
            <option key={opt}>{opt}</option>
          ))}
        </select>
      </div>

      <section className="u-table-card">
        <div className="u-table-wrap">
          <table className="u-table">
            <thead>
              <tr>
                {headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={headers.length + 1}>
                    <div className="u-empty">
                      <span className="u-empty-icon"><meta.icon size={24} /></span>
                      <h3>No {meta.title.toLowerCase()} match</h3>
                      <p>Adjust your search keyword or status filter to view records.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRows.map(({ cells: row, index: sourceIndex }, i) => (
                  <tr key={sourceIndex} className="is-clickable" onClick={() => navigate(`/app/${mode}/${sourceIndex + 1}`)}>
                    {row.map((cell, j) => (
                      <td key={j}>
                        {j === 0 ? (
                          <div className="u-cell-main">
                            <span className={`u-mono ${mode === 'customers' || mode === 'staff' ? 'round' : ''} t${i % 5}`}>
                              {initials(String(cell))}
                            </span>
                            <strong>{cell}</strong>
                          </div>
                        ) : (
                          renderBadge(String(cell))
                        )}
                      </td>
                    ))}
                    <td>
                      <button
                        type="button"
                        className="u-row-arrow"
                        aria-label={`Open ${row[0]}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          navigate(`/app/${mode}/${sourceIndex + 1}`)
                        }}
                      >
                        <ArrowUpRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="u-table-footer">
          <span>Showing 1–{filtered.length} of {filtered.length} records</span>
          <div className="u-pager">
            <button type="button" disabled>Previous</button>
            <button type="button" className="active">1</button>
            <button type="button" disabled>Next</button>
          </div>
        </div>
      </section>
    </div>
  )
}

function RelationshipDetail({
  mode,
  id,
  state,
  canManageStaff,
  onUpdated,
  onBack,
}: {
  mode: string
  id: string
  state: ReturnType<typeof loadState>
  canManageStaff: boolean
  onUpdated: () => void
  onBack: () => void
}) {
  const index = Math.max(0, Number(id) - 1)
  const record =
    mode === 'purchases'
      ? state.purchaseOrders[index]
      : mode === 'suppliers'
        ? state.suppliers[index]
        : mode === 'customers'
          ? state.customers[index]
          : state.staff[index]

  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')
  const [formError, setFormError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [f1, setF1] = useState('')
  const [f2, setF2] = useState('')
  const [f3, setF3] = useState('')
  const [f4, setF4] = useState('')
  const staffReadOnly = mode === 'staff' && !canManageStaff

  const openEdit = () => {
    if (!record) return
    setFormError('')
    if (mode === 'purchases' && 'supplier' in record) {
      setF1(record.supplier)
      setF2(String(record.total))
      setF3(String(record.paid))
      setF4(record.status)
    } else if (mode === 'suppliers' && 'contact' in record) {
      setF1(record.name)
      setF2(record.contact)
      setF3(record.phone)
      setF4(String(record.outstanding))
    } else if (mode === 'customers' && 'loyalty' in record) {
      setF1(record.name)
      setF2(record.phone)
      setF3(record.email)
      setF4(record.loyalty)
    } else if (mode === 'staff' && 'role' in record) {
      setF1(record.name)
      setF2(record.email)
      setF3(record.role)
      setF4(record.status)
    }
    setEditing(true)
  }

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!record || savingEdit) return
    setFormError('')
    if (mode === 'staff') {
      if (!('role' in record)) return
      setSavingEdit(true)
      try {
        const updated = await updateStaffAccount(record.id, {
          name: f1.trim(),
          email: f2.trim(),
          role: f3,
          isActive: f4 !== 'Inactive',
        })
        const now = new Date().toISOString()
        updateState((s) => ({
          ...s,
          user: s.user && s.user.id === updated.id
            ? { ...s.user, name: updated.name, email: updated.email, role: updated.role as typeof s.user.role }
            : s.user,
          staff: s.staff.map((member) => (
            member.id === updated.id
              ? {
                  ...member,
                  name: updated.name,
                  email: updated.email,
                  role: updated.role,
                  status: updated.isActive === false ? 'Inactive' : 'Active',
                }
              : member
          )),
          auditLogs: [{
            id: `aud-${Date.now()}`,
            createdAt: now,
            actor: s.user?.name || 'CR Admin',
            action: `Updated staff account (${updated.role})`,
            module: 'Staff',
            entity: updated.email,
            device: 'Back office',
          }, ...s.auditLogs],
        }))
        onUpdated()
        setEditing(false)
        setSavedMsg('Staff account updated successfully.')
      } catch (error) {
        setFormError(error instanceof Error ? error.message : 'The staff account could not be updated.')
      } finally {
        setSavingEdit(false)
      }
      return
    }
    updateState((s) => {
      const now = new Date().toISOString()
      const log = {
        id: `aud-${Date.now()}`,
        createdAt: now,
        actor: s.user?.name || 'CR Admin',
        action: `Updated ${mode.slice(0, -1)} record`,
        module: mode.charAt(0).toUpperCase() + mode.slice(1),
        entity: f1 || record.id,
        device: 'Back office',
      }
      if (mode === 'purchases') {
        return {
          ...s,
          purchaseOrders: s.purchaseOrders.map((p, i) =>
            i === index
              ? {
                  ...p,
                  supplier: f1,
                  total: Number(f2) || 0,
                  paid: Number(f3) || 0,
                  status: (f4 as typeof p.status) || p.status,
                }
              : p,
          ),
          auditLogs: [log, ...s.auditLogs],
        }
      }
      if (mode === 'suppliers') {
        return {
          ...s,
          suppliers: s.suppliers.map((x, i) =>
            i === index ? { ...x, name: f1, contact: f2, phone: f3, outstanding: Number(f4) || 0 } : x,
          ),
          auditLogs: [log, ...s.auditLogs],
        }
      }
      return {
        ...s,
        customers: s.customers.map((x, i) =>
          i === index ? { ...x, name: f1, phone: f2, email: f3, loyalty: (f4 as typeof x.loyalty) || x.loyalty } : x,
        ),
        auditLogs: [log, ...s.auditLogs],
      }
    })
    onUpdated()
    setEditing(false)
    setSavedMsg('Record updated successfully.')
  }

  const removeRecord = async () => {
    if (!record || deleting) return
    setDeleteError('')
    if (mode === 'staff') {
      setDeleting(true)
      try {
        await deleteStaffAccount(record.id)
        updateState((s) => ({
          ...s,
          staff: s.staff.filter((member) => member.id !== record.id),
          auditLogs: [{
            id: `aud-${Date.now()}`,
            createdAt: new Date().toISOString(),
            actor: s.user?.name || 'CR Admin',
            action: 'Deleted staff account',
            module: 'Staff',
            entity: 'email' in record ? record.email : record.id,
            device: 'Back office',
          }, ...s.auditLogs],
        }))
        onUpdated()
        onBack()
      } catch (error) {
        setDeleteError(error instanceof Error ? error.message : 'The staff account could not be deleted.')
      } finally {
        setDeleting(false)
      }
      return
    }
    updateState((s) => {
      if (mode === 'purchases') return { ...s, purchaseOrders: s.purchaseOrders.filter((_, i) => i !== index) }
      if (mode === 'suppliers') return { ...s, suppliers: s.suppliers.filter((_, i) => i !== index) }
      return { ...s, customers: s.customers.filter((_, i) => i !== index) }
    })
    onUpdated()
    onBack()
  }

  const title = mode === 'purchases' ? 'Purchase order' : mode === 'suppliers' ? 'Supplier' : mode === 'customers' ? 'Customer' : 'Team member'
  const name =
    record && 'name' in record
      ? record.name
      : mode === 'purchases' && record && 'number' in record
        ? record.number
        : title

  let details: [string, string][] =
    mode === 'staff' && record && 'role' in record
      ? [
          ['Role', record.role],
          ['Email', record.email],
          ['Store', record.store],
          ['Sales', String(record.sales)],
          ['Status', record.status],
        ]
      : [
          ['Reference', `STF-${id.padStart(3, '0')}`],
        ]
  const heroStatus = record && 'status' in record ? record.status : 'Active'
  const heroStore = record && 'store' in record ? record.store : 'CR Cosmetics'
  if (mode === 'purchases' && record && 'supplier' in record) {
    details = [
      ['Supplier', record.supplier],
      ['Created date', record.createdAt],
      ['Expected delivery', record.deliveryAt],
      ['Order total', `GH₵ ${record.total.toLocaleString()}`],
      ['Amount paid', `GH₵ ${record.paid.toLocaleString()}`],
      ['Status', record.status],
    ]
  }
  if (mode === 'suppliers' && record && 'contact' in record) {
    details = [
      ['Contact person', record.contact],
      ['Phone', record.phone],
      ['Email', record.email],
      ['Payment terms', record.terms],
      ['Outstanding balance', `GH₵ ${record.outstanding.toLocaleString()}`],
    ]
  }
  if (mode === 'customers' && record && 'loyalty' in record) {
    details = [
      ['Phone', record.phone],
      ['Email', record.email],
      ['Loyalty tier', record.loyalty],
      ['Total purchases', `GH₵ ${record.purchases.toLocaleString()}`],
      ['Last purchase', record.lastPurchase],
      ['Preference', record.preference],
    ]
  }

  return (
    <div className="u-page">
      <div className="u-toolbar">
        <button type="button" className="u-back-link" onClick={onBack}>
          <ChevronLeft size={16} /> Back to {title.toLowerCase()}s
        </button>
        {record && !staffReadOnly && (
          <div className="u-toolbar-actions">
            <button type="button" className="u-btn u-btn-soft" onClick={openEdit}>
              <Pencil size={14} /> Edit record
            </button>
            <button type="button" className="u-btn u-btn-danger" onClick={() => { setDeleteError(''); setConfirmDelete(true) }}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
      </div>

      {savedMsg && (
        <div className="u-alert success">
          <CheckCircle2 size={16} /> {savedMsg}
        </div>
      )}

      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow">{title} record</span>
          <h2>{name}</h2>
          <p>Live CR Cosmetics account profile and operational summary.</p>
        </div>
        <div className="u-hero-chip">
          <span>Status</span>
          <strong>{heroStatus}</strong>
          <small>{heroStore}</small>
        </div>
      </section>

      <div className="u-detail-grid">
        <section className="u-panel">
          <div className="u-panel-head">
            <div>
              <h2>Record details</h2>
              <p>Complete saved profile information</p>
            </div>
          </div>
          {details.map(([label, value]) => (
            <div className="u-kv-row" key={label}>
              <span>{label}</span>
              <b>{value}</b>
            </div>
          ))}
        </section>

        <aside className="u-panel" style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <span className="u-mono round t0" style={{ width: 64, height: 64, fontSize: 20 }}>
            {initials(name)}
          </span>
          <strong style={{ fontSize: 16 }}>{name}</strong>
          <span className="u-badge lilac">{title}</span>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--muted)' }}>
            Active store account linked with sales, stock, and reporting records.
          </p>
        </aside>
      </div>

      {editing && (
        <div className="u-modal-backdrop" onClick={() => setEditing(false)}>
          <form className="u-modal" onClick={(e) => e.stopPropagation()} onSubmit={saveEdit}>
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Edit {title.toLowerCase()}</span>
                <h2>{name}</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setEditing(false)} aria-label="Close"><X size={17} /></button>
            </div>
            <div className="u-form-grid">
              <label className="u-field">
                {mode === 'purchases' ? 'Supplier' : 'Name'}
                <input className="u-input" required value={f1} onChange={(e) => setF1(e.target.value)} />
              </label>
              <label className="u-field">
                {mode === 'purchases' ? 'Order total (GH₵)' : mode === 'suppliers' ? 'Contact person' : mode === 'customers' ? 'Phone' : 'Email'}
                <input className="u-input" required value={f2} onChange={(e) => setF2(e.target.value)} />
              </label>
              <label className="u-field">
                {mode === 'purchases' ? 'Amount paid (GH₵)' : mode === 'suppliers' ? 'Phone' : mode === 'customers' ? 'Email' : 'Role'}
                <input className="u-input" value={f3} onChange={(e) => setF3(e.target.value)} />
              </label>
              <label className="u-field">
                {mode === 'purchases' ? 'Status' : mode === 'suppliers' ? 'Outstanding (GH₵)' : mode === 'customers' ? 'Loyalty tier' : 'Status'}
                {mode === 'purchases' ? (
                  <select value={f4} onChange={(e) => setF4(e.target.value)}>
                    <option>Draft</option>
                    <option>Submitted</option>
                    <option>Partially received</option>
                    <option>Received</option>
                    <option>Cancelled</option>
                  </select>
                ) : mode === 'customers' ? (
                  <select value={f4} onChange={(e) => setF4(e.target.value)}>
                    <option>None</option>
                    <option>Silver</option>
                    <option>Gold</option>
                  </select>
                ) : mode === 'staff' ? (
                  <select value={f4} onChange={(e) => setF4(e.target.value)}>
                    <option>Active</option>
                    <option>Inactive</option>
                  </select>
                ) : (
                  <input className="u-input" type="number" step="0.01" value={f4} onChange={(e) => setF4(e.target.value)} />
                )}
              </label>
            </div>
            {formError && <div className="u-alert warn" role="alert">{formError}</div>}
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setEditing(false)}>Cancel</button>
              <button type="submit" className="u-btn u-btn-primary" disabled={savingEdit}><Save size={15} /> {savingEdit ? 'Saving…' : 'Save changes'}</button>
            </div>
          </form>
        </div>
      )}

      {confirmDelete && (
        <div className="u-modal-backdrop" onClick={() => { if (!deleting) setConfirmDelete(false) }}>
          <section className="u-modal" onClick={(e) => e.stopPropagation()}>
            <div className="u-modal-head">
              <div>
                <span className="u-eyebrow">Confirm deletion</span>
                <h2>Remove {name}?</h2>
              </div>
              <button type="button" className="u-icon-circle" onClick={() => setConfirmDelete(false)} aria-label="Close" disabled={deleting}><X size={17} /></button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>
              {mode === 'staff'
                ? 'This permanently deletes the staff sign-in account. Team members with recorded sales or stock activity must be deactivated instead.'
                : `This removes the ${title.toLowerCase()} record from the store workspace.`}
            </p>
            {deleteError && <div className="u-alert warn" role="alert" style={{ marginTop: 12 }}>{deleteError}</div>}
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setConfirmDelete(false)} disabled={deleting}>Cancel</button>
              <button type="button" className="u-btn u-btn-berry" onClick={() => void removeRecord()} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete record'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

function CreateForm({ mode, canManageStaff, onSaved }: { mode: string; canManageStaff: boolean; onSaved: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [detail, setDetail] = useState('')
  const [extra, setExtra] = useState(mode === 'staff' ? 'Manager' : '')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const title = mode === 'purchases' ? 'Purchase order' : mode === 'suppliers' ? 'Supplier' : mode === 'customers' ? 'Customer' : 'Team member'

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setError('')
    if (mode === 'staff') {
      if (!canManageStaff) {
        setError('Administrator access is required to create staff accounts.')
        return
      }
      setSaving(true)
      try {
        const created = await createStaffAccount({ name: name.trim(), email: detail.trim(), role: extra || 'Manager', password })
        updateState((s) => ({
          ...s,
          staff: [
            ...s.staff.filter((member) => member.id !== created.id),
            {
              id: created.id,
              name: created.name,
              role: created.role,
              email: created.email,
              store: s.store.name || 'CR Cosmetics',
              status: (created.isActive === false ? 'Inactive' : 'Active') as 'Active' | 'Inactive',
              sales: 0,
            },
          ].sort((a, b) => a.name.localeCompare(b.name)),
          auditLogs: [{
            id: `aud-${Date.now()}`,
            createdAt: new Date().toISOString(),
            actor: s.user?.name || 'CR Admin',
            action: `Created staff account (${created.role})`,
            module: 'Staff',
            entity: created.email,
            device: 'Back office',
          }, ...s.auditLogs],
        }))
        onSaved()
        navigate('/app/staff')
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Could not save this staff account.')
      } finally {
        setSaving(false)
      }
      return
    }
    updateState((s) => {
      if (mode === 'suppliers') {
        return {
          ...s,
          suppliers: [
            { id: `s-${Date.now()}`, name, contact: detail, phone: extra, email: '', terms: 'Net 30', outstanding: 0 },
            ...s.suppliers,
          ],
        }
      }
      if (mode === 'customers') {
        return {
          ...s,
          customers: [
            { id: `c-${Date.now()}`, name, phone: detail, email: extra, loyalty: 'None', purchases: 0, lastPurchase: 'No completed purchase', preference: 'Unspecified' },
            ...s.customers,
          ],
        }
      }
      return {
        ...s,
        purchaseOrders: [
          {
            id: `po-${Date.now()}`,
            number: `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(s.purchaseOrders.length + 1).padStart(3, '0')}`,
            supplier: name,
            createdAt: new Date().toISOString().slice(0, 10),
            deliveryAt: extra || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
            total: Number(detail) || 0,
            paid: 0,
            status: 'Draft',
          },
          ...s.purchaseOrders,
        ],
      }
    })
    onSaved()
    navigate(`/app/${mode}`)
  }

  return (
    <div className="u-page">
      <div className="u-toolbar">
        <button type="button" className="u-back-link" onClick={() => navigate(`/app/${mode}`)}>
          <ChevronLeft size={16} /> Back to {title.toLowerCase()}s
        </button>
      </div>

      <section className="u-hero">
        <div className="u-hero-body">
          <span className="u-eyebrow">New record</span>
          <h2>Add {title.toLowerCase()}</h2>
          <p>Enter the required business details to save to CR Cosmetics.</p>
        </div>
      </section>

      <form className="u-panel" onSubmit={save} style={{ maxWidth: 760 }}>
        <div className="u-section-title">
          <span className="u-section-icon lilac"><Plus size={19} /></span>
          <div>
            <h2>{title} information</h2>
            <p>Changes are saved to the secure store workspace.</p>
          </div>
        </div>
        {mode === 'staff' && !canManageStaff && (
          <div className="u-alert warn" role="alert">Administrator access is required to create staff accounts.</div>
        )}
        {error && <div className="u-alert warn" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
        <div className="u-form-grid">
          <label className="u-field">
            {mode === 'purchases' ? 'Supplier name' : 'Full name'}
            <input className="u-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder={mode === 'purchases' ? 'Supplier name' : 'Enter full name'} />
          </label>
          {mode === 'staff' && (
            <label className="u-field">
              Initial password
              <input className="u-input" required minLength={14} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 14 characters" />
            </label>
          )}
          <label className="u-field">
            {mode === 'suppliers' ? 'Contact person' : mode === 'customers' ? 'Phone number' : mode === 'purchases' ? 'Estimated total (GH₵)' : 'Email address'}
            <input className="u-input" required value={detail} onChange={(e) => setDetail(e.target.value)} placeholder={mode === 'suppliers' ? 'Contact person name' : mode === 'customers' ? 'Phone number' : mode === 'purchases' ? '0.00' : 'name@email.com'} />
          </label>
          <label className="u-field">
            {mode === 'suppliers' ? 'Phone number' : mode === 'customers' ? 'Email (optional)' : mode === 'purchases' ? 'Expected delivery date' : 'Role'}
            {mode === 'staff' ? (
              <select className="u-input" value={extra} onChange={(e) => setExtra(e.target.value)}>
                <option>Manager</option>
                <option>Cashier</option>
                <option>Beauty Consultant</option>
                <option>Inventory Staff</option>
                <option>Accountant</option>
                <option>Super Admin</option>
                <option>Administrator</option>
              </select>
            ) : (
              <input
                className="u-input"
                type={mode === 'purchases' ? 'date' : 'text'}
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                placeholder={mode === 'suppliers' ? 'Phone number' : 'optional'}
              />
            )}
          </label>
          {mode === 'staff' && (
            <label className="u-field">
              Assigned store
              <select><option>CR Cosmetics</option></select>
            </label>
          )}
        </div>
        <div className="u-modal-actions" style={{ marginTop: 18 }}>
          <button type="button" className="u-btn u-btn-soft" onClick={() => navigate(`/app/${mode}`)}>Cancel</button>
          <button type="submit" className="u-btn u-btn-primary" disabled={saving || (mode === 'staff' && !canManageStaff)}>
            <Save size={15} /> {saving ? 'Saving…' : 'Save record'}
          </button>
        </div>
      </form>
    </div>
  )
}
