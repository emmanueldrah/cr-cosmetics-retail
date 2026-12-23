import { useEffect, useMemo, useRef } from 'react'
import JsBarcode from 'jsbarcode'
import {
  buildEan13Bars,
  encodeEan13Modules,
  getBarcodeSymbology,
  normalizeBarcode,
} from '../utils/barcode'

interface BarcodeSvgProps {
  value: string
  barHeight?: number
  fontSize?: number
  compact?: boolean
  className?: string
}

/**
 * Renders a scannable vector barcode. EAN-13 is drawn from the GS1 module
 * tables so quiet zones and module widths are exact (11 modules left,
 * 7 modules right, 95 symbol modules). Other printable codes render as
 * Code 128 via JsBarcode with 10-module quiet zones on each side.
 */
export default function BarcodeSvg({ value, barHeight = 48, fontSize = 14, compact = false, className }: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const code = normalizeBarcode(value)
  const symbology = getBarcodeSymbology(code)
  const isEan13 = symbology === 'EAN-13'
  const isCode128 = symbology === 'Code 128'

  const eanModules = useMemo(() => (isEan13 ? encodeEan13Modules(code) : ''), [code, isEan13])
  const eanBars = useMemo(() => (eanModules ? buildEan13Bars(eanModules) : []), [eanModules])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg || !isCode128) return
    while (svg.firstChild) svg.removeChild(svg.firstChild)
    svg.removeAttribute('viewBox')
    svg.removeAttribute('width')
    svg.removeAttribute('height')
    try {
      JsBarcode(svg, code, {
        format: 'CODE128',
        width: compact ? 1.5 : 2,
        height: barHeight,
        displayValue: true,
        fontSize,
        textMargin: compact ? 1 : 2,
        font: 'Arial',
        textAlign: 'center',
        marginTop: 0,
        marginBottom: 0,
        marginLeft: compact ? 15 : 20,
        marginRight: compact ? 15 : 20,
        background: '#ffffff',
        lineColor: '#000000',
      })
    } catch {
      while (svg.firstChild) svg.removeChild(svg.firstChild)
    }
  }, [code, isCode128, barHeight, fontSize, compact])

  if (!isEan13 && !isCode128) return null

  const svgClass = `barcode-svg${className ? ` ${className}` : ''}`

  if (isEan13) {
    return (
      <svg
        className={svgClass}
        viewBox="0 0 113 33"
        preserveAspectRatio="xMidYMid meet"
        shapeRendering="crispEdges"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={`Barcode ${code}`}
      >
        <rect x="0" y="0" width="113" height="33" fill="#ffffff" />
        <g fill="#000000">
          {eanBars.map((bar) => (
            <rect
              key={bar.x}
              x={bar.x}
              y={0}
              width={bar.width}
              height={bar.guard ? 24 : 20}
            />
          ))}
          <g fontFamily="Arial, Helvetica, sans-serif" fontSize="8" fill="#000000">
            <text x="5.5" y="31" textAnchor="middle">{code[0]}</text>
            <text x="35" y="31" textAnchor="middle" letterSpacing="0.15">{code.slice(1, 7)}</text>
            <text x="82" y="31" textAnchor="middle" letterSpacing="0.15">{code.slice(7)}</text>
          </g>
        </g>
      </svg>
    )
  }

  return (
    <svg
      ref={svgRef}
      className={svgClass}
      role="img"
      aria-label={`Barcode ${code}`}
    />
  )
}
