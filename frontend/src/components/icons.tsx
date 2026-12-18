import type { SVGProps } from 'react'

const base = (p: SVGProps<SVGSVGElement>) => ({
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  ...p,
})

export const Icon = {
  drive: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /><path d="M12 3v6.5M4.5 15.5l5.3-2.2M19.5 15.5l-5.3-2.2" /></svg>
  ),
  monitor: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></svg>
  ),
  ai: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z" /></svg>
  ),
  diag: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
  ),
  wrench: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-8 8-4-4 8-8-1.5-1.5a4 4 0 0 0-5-5L13 4z" transform="translate(-2 -1)" /></svg>
  ),
  lab: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" /><path d="M7 15h10" /></svg>
  ),
  sliders: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
  ),
  pause: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M9 5v14M15 5v14" /></svg>
  ),
  play: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M7 5l12 7-12 7z" /></svg>
  ),
  reset: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5M4 4v4.5h4.5" /></svg>
  ),
  alert: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" /></svg>
  ),
  bolt: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>
  ),
  thermo: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z" /></svg>
  ),
  wave: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M2 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0 2 2 2 2" /></svg>
  ),
  download: (p: SVGProps<SVGSVGElement>) => (
    <svg {...base(p)}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>
  ),
}
