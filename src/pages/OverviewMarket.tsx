import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Heart,
  Package,
  Play,
  ShoppingBag,
  Sparkles,
  Sun,
  TrendingUp,
  Users,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { loadState } from '../services/storage'

const barPalette = ['#9B7ACB', '#EF9BAB', '#F2A04B', '#FFD06E', '#A6C97B', '#77B6DA', '#9B7ACB']
const piePalette = ['#A883D5', '#F18D9B', '#F4C66D', '#A8C77F', '#77B5D9', '#9B7ACB']
const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function initials(value: string) {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() || '').join('') || 'CR'
}

export default function OverviewPage() {
  const navigate = useNavigate()
  const state = useMemo(() => loadState(), [])
  const [renderedAt] = useState(() => new Date())
  const [greeting] = useState(() => {
    const hour = renderedAt.getHours()
    return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  })

  const firstName = (state.user?.name || 'CR Admin').split(/\s+/)[0]

  const stats = useMemo(() => {
    const completed = state.sales.filter((sale) => sale.status === 'Completed')
    const netSales = completed.reduce((sum, sale) => sum + sale.total, 0)
    const allVariants = state.products.flatMap((product) => product.variants.map((variant) => ({ variant, min: product.minStock })))
    const totalUnits = allVariants.reduce((sum, item) => sum + item.variant.stock, 0)
    const attention = allVariants.filter((item) => item.variant.stock <= item.min).length

    const now = renderedAt
    const weeklySales = Array.from({ length: 7 }, (_, index) => {
      const start = new Date(now)
      start.setHours(0, 0, 0, 0)
      start.setDate(start.getDate() - (6 - index))
      const end = new Date(start)
      end.setDate(end.getDate() + 1)
      const amount = completed
        .filter((sale) => {
          const at = new Date(sale.createdAt)
          return at >= start && at < end
        })
        .reduce((sum, sale) => sum + sale.total, 0)
      return { day: dayLabels[start.getDay()], amount }
    })

    const categoryValue = new Map<string, number>()
    for (const product of state.products) {
      const value = product.variants.reduce((sum, variant) => sum + variant.stock * variant.retailPrice, 0)
      categoryValue.set(product.category, (categoryValue.get(product.category) || 0) + value)
    }
    const totalCategoryValue = [...categoryValue.values()].reduce((sum, value) => sum + value, 0)
    const categorySales = [...categoryValue.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, value], index) => ({
        name,
        value: totalCategoryValue ? Math.round((value / totalCategoryValue) * 100) : 0,
        color: piePalette[index % piePalette.length],
      }))

    return {
      completed,
      netSales,
      totalUnits,
      attention,
      weeklySales,
      weeklyTotal: weeklySales.reduce((sum, day) => sum + day.amount, 0),
      categorySales,
    }
  }, [state.sales, state.products, renderedAt])

  const featured = useMemo(
    () => state.products.find((product) => product.status === 'Active' && product.image),
    [state.products],
  )

  const recentSales = useMemo(() => {
    return state.sales.slice(0, 3).map((sale) => {
      const item = sale.items[0]
      const product = state.products.find((entry) => entry.id === item?.productId)
      return {
        id: sale.id,
        receipt: sale.receiptNumber,
        name: item?.name || sale.customerName || 'Sale',
        detail: `${sale.items.reduce((sum, line) => sum + line.quantity, 0)} item${sale.items.reduce((sum, line) => sum + line.quantity, 0) === 1 ? '' : 's'} · ${sale.payment.method}`,
        amount: `GH₵ ${sale.total.toFixed(2)}`,
        image: product?.image,
      }
    })
  }, [state.sales, state.products])

  const avgBasket = stats.completed.length ? stats.netSales / stats.completed.length : 0

  return (
    <div className="reference-dashboard">
      <section className="reference-hero">
        {featured?.image ? (
          <img src={featured.image} alt={featured.name} />
        ) : (
          <div className="reference-hero-placeholder" aria-hidden="true" />
        )}
        <div className="hero-copy">
          <span className="hero-eyebrow">
            <Sparkles size={13} /> LIVE STORE DATA
          </span>
          <h2>
            {greeting}, {firstName}{' '}
            <span>
              <Sun size={19} fill="currentColor" />
            </span>
          </h2>
          <p>
            Your live catalogue and sales activity.
            <br />
            Here is today&apos;s snapshot.
          </p>
          <button type="button" onClick={() => navigate('/pos')}>
            <Play size={13} fill="currentColor" /> Start a sale
          </button>
        </div>
        <div className="hero-product">
          <span>FEATURED</span>
          <strong>{featured?.brand || 'Live catalogue'}</strong>
          <small>{featured ? `${featured.category} · ${state.products.length} products` : `${state.products.length} products`}</small>
        </div>
      </section>

      <section className="u-metrics" aria-label="Store performance">
        <article className="u-metric tone-lilac">
          <span className="u-metric-icon"><CircleDollarSign size={19} /></span>
          <small>Net sales</small>
          <strong>GH₵ {stats.netSales.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
          <span className="u-metric-foot">{stats.completed.length} completed sale{stats.completed.length === 1 ? '' : 's'}</span>
        </article>
        <article className="u-metric tone-rose">
          <span className="u-metric-icon"><ShoppingBag size={19} /></span>
          <small>Transactions</small>
          <strong>{state.sales.length}</strong>
          <span className="u-metric-foot">All live orders</span>
        </article>
        <article className="u-metric tone-amber">
          <span className="u-metric-icon"><Clock3 size={19} /></span>
          <small>Average basket</small>
          <strong>GH₵ {avgBasket.toFixed(2)}</strong>
          <span className="u-metric-foot">Per completed sale</span>
        </article>
        <article className="u-metric tone-sky">
          <span className="u-metric-icon"><TrendingUp size={19} /></span>
          <small>Items in stock</small>
          <strong>{stats.totalUnits.toLocaleString()}</strong>
          <span className={`u-metric-foot ${stats.attention > 0 ? 'warn' : 'neutral'}`}>
            {stats.attention} need attention
          </span>
        </article>
      </section>

      <section className="reference-charts">
        <article className="reference-panel">
          <div className="reference-panel-head">
            <h2>Sales overview</h2>
            <button type="button" onClick={() => navigate('/app/reports')}>
              Last 7 days <ChevronDown size={13} />
            </button>
          </div>
          <div className="sales-chart">
            {stats.weeklyTotal === 0 && <div className="chart-empty-note">No completed sales in the last 7 days.</div>}
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.weeklySales} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="rgba(120, 108, 92, 0.14)" strokeDasharray="3 4" />
                <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#625B70', fontWeight: 600 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#81798A' }} tickFormatter={(value) => `${value / 1000}k`} />
                <Tooltip
                  cursor={{ fill: 'rgba(154, 116, 206, 0.08)' }}
                  contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 6px 18px rgba(70,50,90,0.14)', fontSize: 12 }}
                  formatter={(value) => [`GH₵ ${Number(value).toLocaleString()}`, 'Sales']}
                />
                <Bar dataKey="amount" radius={[9, 9, 9, 9]} maxBarSize={48}>
                  {stats.weeklySales.map((item, index) => (
                    <Cell key={item.day} fill={barPalette[index]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="reference-panel">
          <div className="reference-panel-head">
            <h2>Top categories</h2>
            <button type="button" onClick={() => navigate('/app/products')}>
              By stock value <ChevronDown size={13} />
            </button>
          </div>
          <div className="category-chart">
            <div className="category-donut">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats.categorySales}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="58%"
                    outerRadius="94%"
                    paddingAngle={2}
                  >
                    {stats.categorySales.map((item) => (
                      <Cell key={item.name} fill={item.color} stroke="none" />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 6px 18px rgba(70,50,90,0.14)', fontSize: 12 }}
                    formatter={(value) => [`${value}%`, 'Share']}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="category-legend">
              {stats.categorySales.map((item) => (
                <div key={item.name}>
                  <i style={{ background: item.color }} />
                  <span>{item.name}</span>
                  <strong>{item.value}%</strong>
                </div>
              ))}
            </div>
          </div>
        </article>
      </section>

      <section className="reference-lower">
        <article className="reference-panel">
          <div className="reference-panel-head">
            <h2>Recent sales</h2>
            <button type="button" onClick={() => navigate('/app/sales')}>
              See all <ArrowUpRight size={13} />
            </button>
          </div>
          <div className="reference-orders">
            {recentSales.length === 0 ? (
              <div className="reference-empty">No sales have been recorded in the live database yet.</div>
            ) : (
              recentSales.map((item) => (
                <button type="button" key={item.id} onClick={() => navigate(`/app/sales/${item.receipt}`)}>
                  {item.image ? (
                    <img src={item.image} alt="" />
                  ) : (
                    <span className="reference-order-fallback">{initials(item.name)}</span>
                  )}
                  <span>
                    <strong>{item.name}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <b>{item.amount}</b>
                  <i>
                    <ArrowUpRight size={13} />
                  </i>
                </button>
              ))
            )}
          </div>
        </article>

        <article className="reference-panel">
          <div className="reference-panel-head">
            <h2>Stock spotlight</h2>
            <button type="button" onClick={() => navigate('/app/inventory')}>
              See all <ArrowUpRight size={13} />
            </button>
          </div>
          <button type="button" className="stock-feature" onClick={() => navigate('/app/products')}>
            {featured?.image ? (
              <img src={featured.image} alt={featured.name} />
            ) : (
              <span className="stock-feature-placeholder" />
            )}
            <span className="feature-shade" />
            <span className="stock-feature-copy">
              <strong>{featured?.name || 'Live catalogue'}</strong>
              <small>{stats.totalUnits.toLocaleString()} units across {state.products.length} products</small>
            </span>
            <span className="feature-play">
              <Package size={17} />
            </span>
          </button>
        </article>
      </section>

      <button type="button" className="reference-discover" onClick={() => navigate('/app/products')}>
        <span className="discover-star">
          <Heart size={22} fill="currentColor" />
        </span>
        <span>
          <strong>Explore the live catalogue</strong>
          <small>{state.products.length} products and {state.products.reduce((sum, product) => sum + product.variants.length, 0)} variants from the CR Cosmetics database</small>
        </span>
        <span className="discover-button">
          Explore products <ArrowUpRight size={14} />
        </span>
        <span className="discover-sparkle">
          <Users size={20} />
        </span>
      </button>
    </div>
  )
}
