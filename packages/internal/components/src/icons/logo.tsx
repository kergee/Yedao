import type { Ref, SVGProps } from "react"

export const islandPage =
  "M3.25 10.6Q3.25 10.32 3.55 10.19C6.14 8.96 9.54 9.5 11.75 11.74V14A.25.25 0 0 0 12.25 14V11.74C14.46 9.5 17.86 8.96 20.45 10.19Q20.75 10.32 20.75 10.6V17.5C17.48 16.52 16.43 19.55 11.12 17.45Q6.72 15.84 3.25 18.1Z"

export const Logo = ({
  ref,
  accentColor,
  ...props
}: SVGProps<SVGSVGElement> & {
  ref?: Ref<SVGSVGElement | null>
  accentColor?: string
}) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" {...props} ref={ref}>
    <title>页岛</title>
    <rect width="24" height="24" rx="4.8" fill={accentColor || "#075B61"} />
    <circle cx="16.9" cy="6.45" r="2" fill="#FF803E" />
    <path fill="#FFFCF7" d={islandPage} />
  </svg>
)
