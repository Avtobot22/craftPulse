import { Select } from '@gravity-ui/uikit'

export const pageSizes = [25, 50, 100] as const
export type PageSize = (typeof pageSizes)[number]

const pageSizeOptions = pageSizes.map((size) => ({
  value: String(size),
  content: size,
}))

export function PaginationPageSize({
  value,
  onChange,
}: {
  value: number
  onChange: (size: PageSize) => void
}) {
  const selected = String(value)
  const options = pageSizeOptions.some(({ value }) => value === selected)
    ? pageSizeOptions
    : [{ value: selected, content: value }, ...pageSizeOptions]

  return (
    <label className="cp-pagination-size">
      Строк на странице
      <Select
        size="m"
        width="auto"
        popupClassName="cp-select-popup"
        value={[selected]}
        options={options}
        onUpdate={([value]) => {
          const size = pageSizes.find((option) => String(option) === value)
          if (size !== undefined) onChange(size)
        }}
      />
    </label>
  )
}
