import type { Ref, SVGProps } from "react"

export const Folo = ({
  ref,
  ...props
}: SVGProps<SVGSVGElement> & { ref?: Ref<SVGSVGElement | null> }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" {...props} ref={ref}>
    <text
      x="20"
      y="26.5"
      textAnchor="middle"
      fill="currentColor"
      fontFamily="Microsoft YaHei UI, PingFang SC, sans-serif"
      fontSize="19"
      fontWeight="700"
    >
      页岛
    </text>
  </svg>
)
