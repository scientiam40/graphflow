import { useEffect, useState } from "react";
import { Button, Modal, Text } from "@gravity-ui/uikit";
import { request, type DocumentFile, type Page } from "./api";
export function Versions({
  document,
  onClose,
}: {
  document: DocumentFile;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<DocumentFile[]>([]),
    [page, setPage] = useState(1),
    [count, setCount] = useState(0),
    [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    request<Page<DocumentFile>>(
      "/719/api/documents/" + document.document_id + "/versions?page=" + page,
    )
      .then((r) => {
        if (alive) {
          setRows(r.items);
          setCount(r.count);
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [document.document_id, page]);
  return (
    <Modal container={window.document.querySelector<HTMLElement>(".pp719-module") || undefined} open onClose={onClose} aria-labelledby="versions-title">
      <div className="versions-modal">
        <Text id="versions-title" variant="header-2" as="h2">
          Версии документа
        </Text>
        <p className="muted">
          Старые файлы сохраняются. Актуальной становится последняя версия,
          прошедшая проверку безопасности.
        </p>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {rows.map((d) => (
          <div className="version-row" key={d.id}>
            <div>
              <strong>
                Версия {d.number}
                {d.current ? " · актуальная" : ""}
              </strong>
              <p>{d.name}</p>
              <small className="muted">
                {new Date(d.created_at).toLocaleString("ru-RU")} ·{" "}
                {d.state === "clean"
                  ? "Вирусов не найдено"
                  : d.state === "infected"
                    ? "Угроза обнаружена"
                    : "Ожидает проверки"}
              </small>
            </div>
            {d.state === "clean" && (
              <a
                className="file-link"
                href={"/719/api/documents/" + d.id + "/download"}
              >
                Скачать
              </a>
            )}
          </div>
        ))}
        <div className="admin-pagination">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Назад
          </Button>
          <span>Страница {page}</span>
          <Button
            disabled={page * 25 >= count}
            onClick={() => setPage(page + 1)}
          >
            Далее
          </Button>
          <Button view="action" onClick={onClose}>
            Закрыть
          </Button>
        </div>
      </div>
    </Modal>
  );
}
