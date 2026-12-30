export type PublishTransfer = {
  title: string
  text: string
  files: File[]
}

export async function prepareTransfer(
  title: string,
  text: string,
  ids: string[],
  preview: (id: string, thumbnail: boolean) => Promise<string>,
): Promise<PublishTransfer> {
  const files: File[] = []
  for (const id of ids) {
    const source = await preview(id, false)
    const match = /^data:image\/(png|jpeg|webp);base64,/.exec(source)
    if (!match) throw new Error('Unsupported image format')
    const encoded = source.slice(match[0].length)
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    const extension = match[1] === 'jpeg' ? 'jpg' : match[1]
    files.push(new File([bytes], `${String(files.length + 1).padStart(2, '0')}.${extension}`, {
      type: `image/${match[1]}`,
    }))
  }
  return { title, text, files }
}

export function imageData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function richText({ title, text, files }: PublishTransfer) {
  const content = document.createElement('div')
  const heading = document.createElement('h2')
  heading.textContent = title
  content.append(heading)
  for (const file of files) {
    const image = document.createElement('img')
    image.src = await imageData(file)
    image.alt = file.name
    content.append(image)
  }
  for (const line of text.split('\n')) {
    const paragraph = document.createElement('p')
    paragraph.textContent = line
    content.append(paragraph)
  }
  return new Blob([content.innerHTML], { type: 'text/html' })
}

export function copyTransfer(transfer: PublishTransfer) {
  const plain = new Blob([`${transfer.title}\n\n${transfer.text}`], { type: 'text/plain' })
  // Start the write during the click. Image encoding can complete asynchronously.
  return navigator.clipboard.write([new ClipboardItem({
    'text/plain': plain,
    'text/html': richText(transfer),
  })])
}
