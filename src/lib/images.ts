import { uid, type Evidence } from './types.ts'

const MAX_W = 1600

/** Reads a screenshot (pasted or dropped) and shrinks very wide ones so the workbook stays small. */
export function readImage(file: Blob, name = 'screenshot'): Promise<Evidence> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error(`“${name}” is not an image.`))
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read “${name}”.`))
    reader.onload = () => {
      const src = reader.result as string
      const img = new Image()
      img.onerror = () => reject(new Error(`“${name}” could not be opened as an image.`))
      img.onload = () => {
        let { width, height } = img
        let dataUrl = src
        const supported = /^data:image\/(png|jpeg)/.test(src)
        if (width > MAX_W || !supported) {
          const scale = Math.min(1, MAX_W / width)
          width = Math.round(width * scale)
          height = Math.round(height * scale)
          const c = document.createElement('canvas')
          c.width = width
          c.height = height
          c.getContext('2d')!.drawImage(img, 0, 0, width, height)
          dataUrl = c.toDataURL('image/png')
        }
        resolve({ id: uid(), name, dataUrl, width, height })
      }
      img.src = src
    }
    reader.readAsDataURL(file)
  })
}

export function imagesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  return [...data.files].filter((f) => f.type.startsWith('image/'))
}
