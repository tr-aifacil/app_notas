# Testar ditado e acessos

Usa um ambiente de teste com utentes fictícios, um administrador e dois fisioterapeutas. Não são necessárias alterações SQL para esta proposta.

## Ditado na web

1. Cria uma sessão, escreve na secção Subjetiva e grava um ditado curto. Enquanto a app está a gravar ou a transcrever, o botão «Concluir sessão» e os botões de gravação das outras secções ficam indisponíveis.
2. Enquanto esperas, altera a frase escrita. Quando a transcrição chegar, confirma que o ditado é acrescentado ao texto mais recente. Guarda, volta a abrir e confirma ambos os textos. Repete na edição de uma sessão.
3. Nega o microfone e confirma que a escrita continua disponível. Faz outra gravação e simula uma falha de ligação no envio: o texto escrito deve ficar intacto. Usa «Repetir envio» ou «Descartar gravação» antes de guardar.
4. Faz um ditado longo e confirma que a gravação termina aos 90 segundos. Se fechares a sessão enquanto o microfone está ativo, confirma que o indicador de gravação do telemóvel se apaga.

## Acesso aos utentes

1. Na lista, o filtro por fisioterapeuta aparece para o administrador.
2. Como clínico A, cria um utente. O clínico B não deve ver o utente até receber acesso pelo painel «Administração do utente». Revoga o acesso e confirma que deixa de aparecer.
3. Para uma conta de teste criada no Supabase Auth sem entrada em `public.profile`, tenta criar um utente depois de iniciar sessão. A app deve indicar que falta configurar o perfil. Provisiona o perfil com o ID da conta e o papel `clinician` (ou `admin`, só para um administrador). Não desatives as políticas de acesso para resolver o erro.
4. Repete a criação com um código interno já existente. A app indica que o código está em uso.
