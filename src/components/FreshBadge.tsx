import { Badge } from '@mantine/core'

/**
 * "New" on news and videos from the last 7 days, and the countdown ("今日" / "明日" / "明後日" /
 * "あとN日") on events of the next 7 days (src/lib/freshness.ts). A word, not only a colour
 * (SHIG 96, 70). Dark text on the orange: white is only 2.5:1 there (3.5:1 on dark mode's
 * darker orange), the theme's black is 6.1:1 (SHIG 94)
 */
export function NewBadge() {
  return (
    <Badge size="xs" variant="filled" color="orange.6" autoContrast tt="none">
      New
    </Badge>
  )
}

export function UpcomingBadge({ label, size = 'xs' }: { label: string; size?: 'xs' | 'sm' }) {
  return (
    <Badge size={size} variant="light" color="blue">
      {label}
    </Badge>
  )
}
