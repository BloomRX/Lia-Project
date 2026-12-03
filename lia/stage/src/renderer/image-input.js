// Colar ou soltar uma imagem no campo Mensagem entrega o arquivo ao mesmo campo do botão "Anexar imagem":
// mesma validação, mesmo anexo e o mesmo envio explícito.
const message = document.querySelector('#message')
const imageFile = document.querySelector('#image-file')
const imagePick = document.querySelector('#image-pick')

const unavailable = () => message.readOnly || imagePick.disabled

const firstImage = data => [...data.files].find(file => file.type.startsWith('image/'))

function attach(file, event) {
  event.preventDefault()
  const files = new DataTransfer()
  files.items.add(file)
  imageFile.files = files.files
  imageFile.dispatchEvent(new Event('change'))
}

message.addEventListener('paste', (event) => {
  const data = event.clipboardData
  // Texto copiado junto com uma imagem continua sendo colado como texto.
  if (!data || data.types.includes('text/plain') || unavailable())
    return
  const image = firstImage(data)
  if (image)
    attach(image, event)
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
  // Um arquivo solto que não é imagem recebe do botão a mesma mensagem de formato, em vez de silêncio.
  const file = firstImage(event.dataTransfer) ?? event.dataTransfer.files[0]
  if (file)
    attach(file, event)
})
