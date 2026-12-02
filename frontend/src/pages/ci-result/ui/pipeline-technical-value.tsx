export function PipelineTechnicalValue({
  label,
  value,
}: {
  label: string
  value: string
}) {
  return (
    <details className="cp-ci-technical">
      <summary>{label}</summary>
      <code className="cp-ci-fingerprint">{value}</code>
    </details>
  )
}
