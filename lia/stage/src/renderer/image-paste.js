// Colar uma imagem no campo Mensagem entrega o arquivo ao mesmo campo do botão "Anexar imagem":
// mesma validação, mesmo anexo e o mesmo envio explícito.
const message = document.querySelector('#message')
const imageFile = document.querySelector('#image-file')
const imagePick = document.querySelector('#image-pick')

message.addEventListener('paste', (event) => {
  const data = event.clipboardData
  // Texto copiado junto com uma imagem continua sendo colado como texto.
  if (!data || data.types.includes('text/plain') || message.readOnly || imagePick.disabled)
    return
  const image = [...data.files].find(file => file.type.startsWith('image/'))
  if (!image)
    return
  event.preventDefault()
  const files = new DataTransfer()
  files.items.add(image)
  imageFile.files = files.files
  imageFile.dispatchEvent(new Event('change'))
})
