# Модель данных OrientDB

Основная цепочка: `Product` → `ProductCode` → `RegulationSection` → `Requirement` → `Criterion` → `EvidenceDocument` → `AssessmentResult`.

`Regulation` представляет нормативный акт. `Question` можно добавить как отдельный класс, когда pipeline и интерфейс поддерживают опрос предприятия. Для каждого нормативного узла храните источник, редакцию/дату проверки и статус верификации. Уникальный `external_id` нужен для повторяемого импорта без дублей.

Файл `database/schemas/orientdb_schema.osql` — минимальная схема-кандидат, а не экспорт производственной базы.
