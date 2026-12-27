import StarterKit from '@tiptap/starter-kit';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';

export function createTiptapExtensions() {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
      // Disable Link extension so SQL/PySpark identifiers (e.g. users.id, etl.py, data.sh)
      // never autolink or trigger window.open() on click.
      link: false,
    }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
  ];
}
