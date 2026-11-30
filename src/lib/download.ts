/** Triggers a browser download of `text` as `filename` (Blob + temporary <a download>). */
export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // some browsers start reading the blob after click() returns; keep it alive for a while
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
