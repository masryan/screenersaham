# Validasi struktur dan kerapian berkas .xlsx hasil ekspor (dipanggil oleh rt-ingest.test.js). Butuh: pip install openpyxl
import sys, zipfile
from openpyxl import load_workbook
for path in sys.argv[1:]:
    z = zipfile.ZipFile(path); assert z.testzip() is None, "zip rusak: " + path
    wb = load_workbook(path)                      # gagal bila XML/gaya tidak valid
    names = wb.sheetnames
    assert names[0] == "Info", "lembar pertama harus Info: %r" % names
    assert len(names) >= 3, "terlalu sedikit lembar: %r" % names
    assert len(set(n.lower() for n in names)) == len(names), "nama lembar kembar"
    info = wb["Info"]; assert info["A1"].value, "judul Info kosong"
    seen_pct = seen_time = seen_int = False
    for ws in wb.worksheets[1:]:
        assert ws.max_row >= 2 and ws.max_column >= 2, "lembar kosong: " + ws.title
        assert ws.freeze_panes == "A2", "header tidak terkunci: " + ws.title
        assert ws.auto_filter.ref and ws.auto_filter.ref.startswith("A1:"), "tanpa filter: " + ws.title
        for c in ws[1]:
            assert c.value is not None and c.font.b, "header tidak tebal: %s!%s" % (ws.title, c.coordinate)
            assert c.fill.fgColor.rgb in ("FF1F3864", "001F3864"), "header tanpa warna: " + ws.title
        for col in range(1, ws.max_column + 1):
            w = ws.column_dimensions[ws.cell(1, col).column_letter].width
            assert w and 8 <= w <= 60, "lebar kolom aneh %s kol %d: %r" % (ws.title, col, w)
            for r in range(2, ws.max_row + 1):
                c = ws.cell(r, col); v = c.value
                assert v not in (-999, -1.0) or ws.title.startswith("Riwayat"), "penanda kosong bocor (%r) di %s!%s" % (v, ws.title, c.coordinate)
                if isinstance(v, (int, float)) and c.number_format.startswith("0.0\"%\""): seen_pct = True
                if hasattr(v, "year"): seen_time = True
                if isinstance(v, (int, float)) and c.number_format == "#,##0": seen_int = True
    assert seen_int, "tidak ada kolom angka berformat ribuan"
    print("OK", path, names)
