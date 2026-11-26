/** Best name for a chat participant or sender: display name, then full name, then email handle. */
export function getPersonName(person: unknown): string {
  if (!person || typeof person !== 'object') return ''

  const { name, fullName, email } = person as Record<string, unknown>
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

  return text(name) || text(fullName) || (text(email).split('@')[0] ?? '')
}
