// Colar ou soltar uma imagem no campo Mensagem entrega o arquivo ao mesmo campo do botão "Anexar imagem":
// mesma validação, mesmo anexo e o mesmo envio explícito.
const message = document.querySelector('#message')
const imageFile = document.querySelector('#image-file')
const imagePick = document.querySelector('#image-pick')

const unavailable = () => message.readOnly || imagePick.disabled

function attach(data, event) {
  const image = [...data.files].find(file => file.type.startsWith('image/'))
  if (!image)
    return
  event.preventDefault()
  const files = new DataTransfer()
  files.items.add(image)
  imageFile.files = files.files
  imageFile.dispatchEvent(new Event('change'))
}

message.addEventListener('paste', (event) => {
  const data = event.clipboardData
  // Texto copiado junto com uma imagem continua sendo colado como texto.
  if (!data || data.types.includes('text/plain') || unavailable())
    return
  attach(data, event)
})

// Só arquivos: arrastar um trecho de texto para o campo continua funcionando como antes.
message.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files') || unavailable())
    return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
})
message.addEventListener('drop', (event) => {
  if (!event.dataTransfer?.types.includes('Files') || unavailable())
    return
  attach(event.dataTransfer, event)
})
