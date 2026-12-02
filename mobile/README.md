# Piloto móvel · Espaço N Saúde

O piloto permite iniciar sessão, procurar um utente atribuído, abrir um episódio ativo, ditar uma ou mais secções e guardar uma nova sessão. Usa a caixa de autorização do próprio telemóvel quando carregas em «Gravar ditado». O limite é de 90 segundos por gravação. A administração de utentes, os relatórios e a edição de sessões antigas continuam disponíveis na web.

## Configurar para testar

1. Disponibiliza uma pré-visualização do Next.js em HTTPS com o endpoint atualizado `POST /api/audio/transcribe`. A chave `OPENAI_API_KEY` fica na configuração do servidor.
2. Usa um projeto Supabase de teste com as migrações existentes, dois perfis de fisioterapeuta, um administrador e utentes fictícios. Para o mesmo ambiente, copia `.env.example` para `.env.local` nesta pasta e preenche as três variáveis. A chave Supabase tem de ser a pública (`publishable` ou `anon`); nunca coloques aqui a chave OpenAI, `service_role` ou uma chave Supabase secreta. O URL da app deve ser o domínio da pré-visualização, sem caminhos.
3. Na pasta `mobile`, corre `npm ci` e `npm run typecheck`. Para criar um APK interno, configura as mesmas três variáveis públicas no ambiente `preview` do projeto EAS e corre `npx eas-cli build --profile preview --platform android`. Instala o APK resultante num Android. Se a Vercel proteger a pré-visualização, usa um ambiente de teste cujo endpoint aceite chamadas autenticadas da app, sem incorporar códigos de acesso no APK.
4. Faz a primeira gravação com dados fictícios. A autorização deve aparecer como pedido da app. Depois de parar, confirma que o texto é editável e que a sessão aparece na versão web.

## Verificação do piloto

- Negar a autorização: ainda é possível escrever; se o telemóvel já não voltar a perguntar, abre as definições da app.
- Autorizar: grava em português de Portugal, incluindo um número e um termo clínico. Edita a nota enquanto a transcrição está pendente. Confirma que o texto ditado é acrescentado ao texto mais recente.
- Cortar a rede após iniciar a gravação: «Concluir sessão» aguarda; volta a ligar e usa «Repetir envio», ou descarta. Testa também pôr a app em segundo plano durante a gravação.
- Entrar com o segundo fisioterapeuta: não deve ver o utente nem aceder aos episódios até o administrador o atribuir na web. Depois de revogar o acesso, confirma que o utente deixa de aparecer e que já não se pode guardar uma sessão para esse episódio.
- Terminar sessão e voltar a abrir a app: confirma que os rascunhos não são recuperados do dispositivo. O ficheiro de áudio fica temporariamente na área privada da app enquanto grava ou aguarda reenvio e é eliminado ao concluir ou descartar. A app limpa restos de gravação quando volta a abrir.

O servidor valida a sessão Supabase e continua a usar o mesmo modelo de transcrição. O piloto não grava em segundo plano e não guarda rascunhos offline. O teste físico e a distribuição iOS ficam para uma fase posterior.
