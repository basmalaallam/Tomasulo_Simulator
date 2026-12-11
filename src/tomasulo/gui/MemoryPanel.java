package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.Dimension;
import java.util.ArrayList;
import java.util.List;

import javax.swing.Box;
import javax.swing.JComboBox;
import javax.swing.JPanel;
import javax.swing.JSpinner;
import javax.swing.JTable;
import javax.swing.SpinnerNumberModel;
import javax.swing.table.DefaultTableModel;

import tomasulo.Cache;
import tomasulo.Format;
import tomasulo.Isa;
import tomasulo.Memory;
import tomasulo.SimulationError;
import tomasulo.Simulator;

/** Cache & memory page: the cache lines and a view of main memory (hex, binary or typed values). */
class MemoryPanel extends JPanel {
    private final Main app;
    private final JTable cacheTable = Ui.table("Line", "Valid", "Block", "Address range", "Loaded", "Last used", "Hits", "Last access", "Filling until");
    private final JTable memTable = Ui.table("Address");
    private final Ui.Card cacheCard = new Ui.Card("Data cache", "");
    private final Ui.Card memCard = new Ui.Card("Main memory", "");
    private final JComboBox<String> view = new JComboBox<>(new String[] {"bytes (hex)", "bits (binary, 8 bytes per row)", "double", "dword", "word"});
    private final JSpinner start = new JSpinner(new SpinnerNumberModel(0, 0, 1 << 20, 16));

    MemoryPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        setOpaque(false);
        view.addActionListener(e -> refresh());
        start.addChangeListener(e -> refresh());
        start.setPreferredSize(new Dimension(90, 30));
        Ui.mono(cacheTable, 0, 2, 3, 4, 5, 6);
        Ui.cellStyle(cacheTable, (cell, t, row, col, text) -> {
            boolean valid = "yes".equals(String.valueOf(t.getValueAt(row, 1)));
            if (!valid) cell.setForeground(Ui.TEXT3);
            else if (col == 1) Ui.dot(cell, Ui.GREEN);
            else if (col == 7) cell.setForeground(text.startsWith("hit") ? Ui.GREEN : Ui.AMBER);
            else if (col == 8 && !text.isEmpty()) cell.setForeground(Ui.ORANGE);
        });
        cacheCard.body(Ui.flush(cacheTable), false);

        Ui.cellStyle(memTable, (cell, t, row, col, text) -> {
            cell.setFont(Ui.MONO);
            if (col == 0) cell.setForeground(Ui.TEXT3);
            else if (text.equals("00") || text.equals("00000000") || text.equals("0") || text.equals("0.00")) cell.setForeground(Ui.TEXT3);
            else cell.setForeground(Ui.ACCENT);
        });
        memTable.setRowHeight(26);
        memCard.actions.add(Ui.label("Show as", Ui.SMALL, Ui.TEXT3));
        memCard.actions.add(view);
        memCard.actions.add(Box.createHorizontalStrut(6));
        memCard.actions.add(Ui.label("from address", Ui.SMALL, Ui.TEXT3));
        memCard.actions.add(start);
        memCard.body(Ui.scrollTable(memTable, 600), false);

        JPanel content = Ui.column();
        content.add(cacheCard);
        content.add(Box.createVerticalStrut(14));
        content.add(memCard);
        add(Ui.page("Cache & memory", "Fully associative LRU cache, write-through with write-allocate. Memory is byte addressable and little-endian.", content), BorderLayout.CENTER);
    }

    void refresh() {
        Simulator sim = app.sim;
        byte[] memory;
        Cache cache;
        String error = null;
        if (sim != null) {
            memory = sim.memory;
            cache = sim.cache;
        } else {
            // Before Start: the initial memory image and the empty cache.
            try {
                memory = Memory.create(app.config.memorySize, app.config.initialMemory, app.config.randomMemory, app.config.memorySeed);
            } catch (SimulationError e) {
                memory = new byte[0];
                error = e.getMessage();
            }
            cache = app.config.blockSize > 0 && app.config.cacheSize > 0 ? new Cache(app.config) : null;
        }

        List<Object[]> rows = new ArrayList<>();
        if (cache != null) {
            int bs = cache.blockSize;
            int now = sim == null ? 0 : sim.cycle;
            for (Cache.Line l : cache.lines) {
                rows.add(new Object[] {l.index, l.valid ? "yes" : "no", l.valid ? l.block : "",
                    l.valid ? Format.hex(l.block * bs) + " - " + Format.hex(l.block * bs + bs - 1) : "", l.valid ? l.loadedCycle : "", l.valid ? l.lastUsed : "",
                    l.valid ? l.hits : "", l.lastAccess == null ? "" : l.lastAccess + " (cycle " + l.lastAccessCycle + ")",
                    l.valid && l.readyCycle >= now ? "cycle " + l.readyCycle : ""});
            }
            cacheCard.sub.setText(String.format("%d lines of %d bytes · %d accesses · %d hits · %d misses · %d evictions", cache.numLines, bs,
                    cache.accesses, cache.hits, cache.misses, cache.evictions));
        }
        Ui.setRows(cacheTable, rows);

        String v = (String) view.getSelectedItem();
        boolean bits = v.startsWith("bits");
        boolean bytes = v.startsWith("bytes");
        int perRow = bits ? 8 : 16;
        int step = bytes || bits ? 1 : Isa.width(v);
        List<String> cols = new ArrayList<>();
        cols.add("Address");
        for (int k = 0; k < perRow; k += step) cols.add("+" + k);
        List<Object[]> mrows = new ArrayList<>();
        int from = (Integer) start.getValue();
        for (int r = 0; r < 32; r++) {
            int base = from + r * perRow;
            if (base >= memory.length) break;
            Object[] row = new Object[cols.size()];
            row[0] = base + "  " + Format.hex(base);
            int c = 1;
            for (int k = 0; k < perRow; k += step, c++) {
                int a = base + k;
                if (a + step > memory.length) continue;
                if (bytes) row[c] = String.format("%02X", memory[a] & 0xff);
                else if (bits) row[c] = String.format("%8s", Integer.toBinaryString(memory[a] & 0xff)).replace(' ', '0');
                else row[c] = Format.num(Memory.load(memory, a, v));
            }
            mrows.add(row);
        }
        ((DefaultTableModel) memTable.getModel()).setDataVector(mrows.toArray(new Object[0][]), cols.toArray());
        memTable.getColumnModel().getColumn(0).setPreferredWidth(130);
        memCard.sub.setText(error != null ? "Invalid memory configuration: " + error
                : sim == null ? memory.length + " bytes · initial image (no simulation loaded)" : memory.length + " bytes · at the end of cycle " + sim.cycle);
        memCard.sub.setForeground(error != null ? Ui.RED : Ui.TEXT3);
    }
}
