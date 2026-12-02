export const maxConversations = 12

export type ConversationAction = 'create' | 'create-project' | 'select' | 'delete'

// O Main recusa uma troca devolvendo apenas `undefined`. Só criar passa do limite
// de conversas; qualquer outra recusa vem de uma operação em andamento ou de um
// pedido que o Stage não aceita, e dizer "limite" nesses casos engana a pessoa.
export function conversationRefusal(action: ConversationAction, conversationCount: number): 'limit' | 'busy' {
  const creates = action === 'create' || action === 'create-project'
  return creates && conversationCount >= maxConversations ? 'limit' : 'busy'
}
