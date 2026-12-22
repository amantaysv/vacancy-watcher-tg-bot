import { Client } from "@notionhq/client";

// Запись совпадений в базу Notion «Вакансии из Telegram».
// Включается, только если задан NOTION_TOKEN. Любая ошибка Notion логируется
// и не мешает пересылке в Telegram.

const DEFAULT_DATABASE_ID = "43ef844d04ee812cad63c1ec8afaa770";

export interface NotionVacancy {
  role: string;
  company?: string;
  channel: string;
  url: string; // https://t.me/<channel>/<id>, он же ключ дедупа
  body: string;
  postedAt: Date | null;
  matched: string[];
}

const token = process.env.NOTION_TOKEN ?? "";
const databaseId = process.env.NOTION_DATABASE_ID || DEFAULT_DATABASE_ID;
const notion = token ? new Client({ auth: token }) : null;

export const notionEnabled = notion !== null;

// Chat id владельца базы: пишем в Notion только его совпадения.
// Если не задан, пишем совпадения любого пользователя бота.
export const notionChatId = process.env.NOTION_CHAT_ID?.trim() || null;

// Notion API 2025-09-03: страницы создаются в data source, а не в database.
// id data source берём из базы один раз и кэшируем.
let dataSourceIdPromise: Promise<string> | undefined;

function getDataSourceId(client: Client): Promise<string> {
  dataSourceIdPromise ??= client.databases.retrieve({ database_id: databaseId }).then((db) => {
    const id = "data_sources" in db ? db.data_sources[0]?.id : undefined;
    if (!id) throw new Error(`У базы ${databaseId} нет data source`);
    return id;
  });
  // если запрос упал, следующий вызов попробует снова
  dataSourceIdPromise.catch(() => {
    dataSourceIdPromise = undefined;
  });
  return dataSourceIdPromise;
}

// rich_text: максимум 2000 символов на один text-объект
const richText = (s = "") => (s ? [{ text: { content: s.slice(0, 2000) } }] : []);

// В multi-select нельзя запятые, и имя опции до 100 символов
const selectName = (s: string) => s.replace(/,/g, " ").trim().slice(0, 100);

export async function saveVacancy(v: NotionVacancy): Promise<void> {
  if (!notion) return;
  const dataSourceId = await getDataSourceId(notion);

  const dup = await notion.dataSources.query({
    data_source_id: dataSourceId,
    filter: { property: "Ссылка", url: { equals: v.url } },
    page_size: 1,
  });
  if (dup.results.length) return;

  const matched = [...new Set(v.matched.map(selectName).filter(Boolean))];

  await notion.pages.create({
    parent: { type: "data_source_id", data_source_id: dataSourceId },
    properties: {
      Роль: { title: richText(v.role.slice(0, 200) || "Вакансия") },
      Компания: { rich_text: richText(v.company) },
      Канал: { rich_text: richText(v.channel) },
      Ссылка: { url: v.url },
      Текст: { rich_text: richText(v.body) },
      ...(v.postedAt ? { Опубликовано: { date: { start: v.postedAt.toISOString() } } } : {}),
      Совпало: { multi_select: matched.map((name) => ({ name })) },
      Статус: { select: { name: "Новая" } },
    },
  });
}
