# Base de conocimientos y proveedores IA

El flujo de atención es `knowledge_retrieval → llm`. La recuperación utiliza embeddings y pgvector; el proveedor LLM genera la respuesta a partir de los fragmentos recuperados. El simulador de la base ejecuta ambos pasos sin enviar mensajes a clientes.

## Activación

1. En Supabase, aplicar `database/migrations/016_rag_integrity.sql` después de `database/schema_modules.sql` y `database/migrations/010_knowledge_chunks.sql`. La migración añade el modelo de embeddings por base y una búsqueda limitada por organización, documento listo y modelo. Requiere que el backend use `SUPABASE_SERVICE_ROLE_KEY`.
2. Configurar OpenAI o Gemini en **Proveedores IA** para generar embeddings. Para las respuestas se puede utilizar cualquiera de los proveedores implementados: OpenAI, Gemini, Anthropic, DeepSeek o una API compatible con OpenAI. El proveedor de respuestas puede ser diferente al de embeddings.
3. Abrir cada base y pulsar **Reindexar** en sus documentos existentes. La migración marca los índices antiguos sin modelo verificable como pendientes de reindexar mediante el estado `error`. El texto original se conserva.
4. Esperar el estado `ready` y comprobar que existan fragmentos. La pantalla actualiza los documentos en procesamiento cada tres segundos y muestra los errores de indexación.
5. Probar una pregunta conocida y otra sin información en el simulador. La primera debe recuperar fuentes; la segunda debe reconocer que falta información o marcar derivación según la opción elegida.
6. En el flujo del bot, seleccionar la base en `knowledge_retrieval` y conectar ese nodo a `llm`. Elegir un proveedor activo y su modelo de respuesta.

La primera indexación fija el modelo de embeddings de la base. Agregar otro proveedor no cambia ese modelo. Si el proveedor fijado deja de estar disponible, se informa el error en lugar de mezclar vectores incompatibles. Para usar otro modelo, crear una nueva base y volver a agregar sus documentos.

Las URL son referencias: se debe pegar también el texto de la página. No se descargan páginas ni se extrae texto de PDF automáticamente.

## Continuidad de la conversación

El bot lee hasta 20 mensajes recientes de la misma organización, conversación y contacto, con un máximo de 16000 caracteres. Usa los mensajes anteriores al mensaje entrante; no incluye mensajes futuros en espera ni vuelve a añadir la pregunta actual. El historial se obtiene de los mensajes guardados, por lo que no depende de la memoria del proceso.

Cuando hay historial, el proveedor del nodo LLM interpreta la pregunta antes de buscar documentos. Por ejemplo, después de preguntar por la dirección de sede Centro, “¿cuánto cuesta la revisión técnica?” se convierte en una búsqueda sobre el precio de revisión técnica en sede Centro. Si luego se pregunta por sede Norte, la nueva referencia reemplaza la anterior. Esta interpretación utiliza una llamada adicional al LLM.

La respuesta recibe el historial y las fuentes de la búsqueda actual. El historial sirve para resolver referencias; los datos comerciales se verifican contra las fuentes actuales. Si hay varias sedes o servicios posibles sin una selección clara, se instruye al modelo para pedir aclaración.

El simulador conserva los intercambios exitosos y permite seguir preguntando. **Nueva conversación** limpia su historial; cambiar de base también lo reinicia. Este cambio no necesita una migración adicional.

## Comportamiento ante fallos

- La interfaz propaga los errores de la API; no sustituye documentos, respuestas o configuraciones por ejemplos ficticios.
- El simulador y el servicio validan la organización antes de recuperar contenido.
- Solo se consultan documentos `ready` con el mismo modelo y proveedor del embedding de la consulta.
- Si no se recuperan fuentes, no se solicita una respuesta libre al LLM.
- El contexto RAG no se reutiliza entre ejecuciones del bot. Un error de recuperación o generación provoca el mensaje de respaldo y el estado de atención humana.
- Un proveedor solicitado explícitamente no se sustituye por otro sin indicarlo.
- La indexación se ejecuta en el proceso del backend. Si este se reinicia durante el procesamiento, utilizar **Reindexar** para recuperar el documento; no hay una cola persistente de indexación.

## Verificación local

Desde `backend`:

```sh
npm run type-check
npm test -- --runInBand src/knowledge/__tests__/rag.test.ts src/modules/knowledge/__tests__/simulate.test.ts
```

Estas pruebas simulan Supabase y los proveedores. Verifican el aislamiento entre organizaciones, modelo fijo, dimensiones del embedding, errores de búsqueda/indexación, respuestas sin fuentes y contexto enviado al LLM. La prueba real de extremo a extremo requiere aplicar la migración e indexar documentos con un proveedor activo.
