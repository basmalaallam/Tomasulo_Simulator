package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.FlowLayout;
import java.util.ArrayList;
import java.util.List;

import javax.swing.JComboBox;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JSpinner;
import javax.swing.JSplitPane;
import javax.swing.JTable;
import javax.swing.SpinnerNumberModel;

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
    private final JLabel cacheSummary = new JLabel();
    private final JLabel memNote = new JLabel();
    private final JComboBox<String> view = new JComboBox<>(new String[] {"bytes (hex)", "bits (binary, 8 bytes per row)", "double", "dword", "word"});
    private final JSpinner start = new JSpinner(new SpinnerNumberModel(0, 0, 1 << 20, 16));

    MemoryPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        view.addActionListener(e -> refresh());
        start.addChangeListener(e -> refresh());
        JPanel cachePanel = Ui.section("Data cache", cacheTable);
        cachePanel.add(cacheSummary, BorderLayout.SOUTH);
        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT));
        bar.add(new JLabel("Show as:"));
        bar.add(view);
        bar.add(new JLabel("  from address:"));
        bar.add(start);
        bar.add(memNote);
        JPanel memPanel = Ui.section("Main memory (byte addressable, little-endian)", memTable);
        memPanel.add(bar, BorderLayout.SOUTH);
        JSplitPane split = new JSplitPane(JSplitPane.VERTICAL_SPLIT, cachePanel, memPanel);
        split.setResizeWeight(0.4);
        add(split, BorderLayout.CENTER);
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
            cacheSummary.setText(String.format("  %d lines of %d bytes · accesses %d · hits %d · misses %d · evictions %d", cache.numLines, bs,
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
            row[0] = base + " (" + Format.hex(base) + ")";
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
        ((javax.swing.table.DefaultTableModel) memTable.getModel()).setDataVector(mrows.toArray(new Object[0][]), cols.toArray());
        memTable.getColumnModel().getColumn(0).setPreferredWidth(110);
        memNote.setText(error != null ? "  Invalid memory configuration: " + error
                : sim == null ? "  No simulation loaded: showing the initial memory image." : "  Memory at the end of cycle " + sim.cycle + ".");
    }
}
