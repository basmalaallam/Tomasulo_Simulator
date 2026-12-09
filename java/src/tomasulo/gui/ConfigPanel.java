package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.FlowLayout;
import java.awt.GridBagConstraints;
import java.awt.GridBagLayout;
import java.awt.GridLayout;
import java.awt.Insets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import javax.swing.BorderFactory;
import javax.swing.DefaultCellEditor;
import javax.swing.JButton;
import javax.swing.JComboBox;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTable;
import javax.swing.JTextArea;
import javax.swing.JTextField;
import javax.swing.table.DefaultTableModel;

import tomasulo.Isa;
import tomasulo.SimConfig;

/**
 * Configuration page: latencies, station counts, queue, cache, memory fill,
 * predictor start state, cycle limit, initial registers and memory values.
 * Press "Apply" to use the values; problems are listed at the bottom.
 */
class ConfigPanel extends JPanel {
    private final Main app;
    private final Map<String, JTextField> fields = new LinkedHashMap<>();
    private final JComboBox<String> fill = new JComboBox<>(new String[] {"course", "double", "word", "zero"});
    private final JComboBox<String> predictor = new JComboBox<>(new String[] {"00 (Strongly Not Taken)", "01 (Weakly Not Taken)", "10 (Weakly Taken)", "11 (Strongly Taken)"});
    private final DefaultTableModel regModel = new DefaultTableModel(new String[] {"Register (e.g. F4, R1)", "Value"}, 0);
    private final DefaultTableModel memModel = new DefaultTableModel(new String[] {"Address", "Type", "Value"}, 0);
    private final JTextArea problems = new JTextArea(4, 40);
    private final JButton apply = new JButton("Apply");
    private final JLabel lockNote = new JLabel();
    private final JTable regs;
    private final JTable mem;

    ConfigPanel(Main app) {
        super(new BorderLayout());
        this.app = app;

        JPanel lat = grid("Latencies (cycles)");
        for (String k : Isa.LATENCY_KEYS) addField(lat, "lat." + k, Isa.latencyLabel(k));
        addNote(lat, "Loads/stores: the cache time (hit latency, + miss penalty on a miss).");
        JPanel st = grid("Reservation stations / buffers");
        for (String g : Isa.GROUPS) addField(st, "st." + g, Isa.groupLabel(g));
        addField(st, "queue", "Instruction queue size");
        JPanel cache = grid("Data cache (fully associative, LRU, write-through)");
        addField(cache, "cacheSize", "Cache size (bytes)");
        addField(cache, "blockSize", "Block size (bytes, power of 2)");
        addField(cache, "hitLatency", "Hit latency (cycles)");
        addField(cache, "missPenalty", "Miss penalty (cycles)");
        JPanel other = grid("Memory, predictor, safety");
        addField(other, "memorySize", "Memory size (bytes)");
        addRow(other, "Initial memory", fill);
        addField(other, "memorySeed", "Random seed (double/word fill)");
        addRow(other, "Predictor start state", predictor);
        addField(other, "maxCycles", "Cycle limit");
        addNote(other, "course = bytes 0-79 hold 4, 2, 3, 6, 5, 10, 7, 8, 9, 9 (needs at least 80 bytes).");

        JPanel forms = new JPanel(new GridLayout(2, 2, 10, 10));
        forms.add(lat);
        forms.add(st);
        forms.add(cache);
        forms.add(other);

        regs = new JTable(regModel);
        mem = new JTable(memModel);
        mem.getColumnModel().getColumn(1).setCellEditor(new DefaultCellEditor(new JComboBox<>(new String[] {"double", "word", "dword", "byte"})));
        JPanel tables = new JPanel(new GridLayout(1, 2, 10, 0));
        tables.add(editableTable("Initial registers", regs, regModel, new Object[] {"F0", "0"}));
        tables.add(editableTable("Initial memory values (override the fill)", mem, memModel, new Object[] {"0", "double", "0"}));

        JPanel center = new JPanel(new BorderLayout(10, 10));
        center.setBorder(BorderFactory.createEmptyBorder(10, 10, 10, 10));
        center.add(forms, BorderLayout.NORTH);
        center.add(tables, BorderLayout.CENTER);

        apply.addActionListener(e -> applyChanges());
        JButton defaults = new JButton("Reset to defaults");
        defaults.addActionListener(e -> {
            app.config = new SimConfig();
            loadFromConfig();
            applyChanges();
        });
        problems.setEditable(false);
        problems.setLineWrap(true);
        JPanel bottom = new JPanel(new BorderLayout());
        JPanel buttons = new JPanel(new FlowLayout(FlowLayout.LEFT));
        buttons.add(apply);
        buttons.add(defaults);
        buttons.add(lockNote);
        bottom.add(buttons, BorderLayout.NORTH);
        bottom.add(new JScrollPane(problems), BorderLayout.CENTER);

        add(new JScrollPane(center), BorderLayout.CENTER);
        add(bottom, BorderLayout.SOUTH);
        loadFromConfig();
    }

    private static JPanel grid(String title) {
        JPanel p = new JPanel(new GridBagLayout());
        p.setBorder(BorderFactory.createTitledBorder(title));
        return p;
    }

    private void addRow(JPanel p, String label, JComponent c) {
        GridBagConstraints g = new GridBagConstraints();
        g.gridy = p.getComponentCount() / 2;
        g.insets = new Insets(2, 6, 2, 16);
        g.anchor = GridBagConstraints.WEST;
        p.add(new JLabel(label + " "), g);
        g.gridx = 1;
        g.fill = GridBagConstraints.HORIZONTAL;
        g.weightx = 1;
        p.add(c, g);
    }

    private void addField(JPanel p, String key, String label) {
        JTextField f = new JTextField(8);
        fields.put(key, f);
        addRow(p, label, f);
    }

    private void addNote(JPanel p, String text) {
        GridBagConstraints g = new GridBagConstraints();
        g.gridy = 100;
        g.gridwidth = 2;
        g.anchor = GridBagConstraints.WEST;
        g.insets = new Insets(4, 6, 2, 6);
        JLabel l = new JLabel(text);
        l.setFont(l.getFont().deriveFont(11f));
        p.add(l, g);
        p.add(new JLabel(), g); // keeps the row count even for addRow
    }

    private JPanel editableTable(String title, JTable t, DefaultTableModel m, Object[] newRow) {
        JButton add = new JButton("Add");
        add.addActionListener(e -> m.addRow(newRow.clone()));
        JButton remove = new JButton("Remove selected");
        remove.addActionListener(e -> {
            if (t.isEditing()) t.getCellEditor().stopCellEditing();
            int r = t.getSelectedRow();
            if (r >= 0) m.removeRow(r);
        });
        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT));
        bar.add(add);
        bar.add(remove);
        JPanel p = Ui.section(title, t);
        p.add(bar, BorderLayout.SOUTH);
        p.setPreferredSize(Ui.size(400, 220));
        return p;
    }

    /** Shows the values of app.config in the form. */
    void loadFromConfig() {
        SimConfig c = app.config;
        for (String k : Isa.LATENCY_KEYS) fields.get("lat." + k).setText("" + c.latencies.get(k));
        for (String g : Isa.GROUPS) fields.get("st." + g).setText("" + c.stations.get(g));
        fields.get("queue").setText("" + c.queueSize);
        fields.get("cacheSize").setText("" + c.cacheSize);
        fields.get("blockSize").setText("" + c.blockSize);
        fields.get("hitLatency").setText("" + c.hitLatency);
        fields.get("missPenalty").setText("" + c.missPenalty);
        fields.get("memorySize").setText("" + c.memorySize);
        fields.get("memorySeed").setText("" + c.memorySeed);
        fields.get("maxCycles").setText("" + c.maxCycles);
        fill.setSelectedItem(c.randomMemory);
        predictor.setSelectedIndex(c.predictorInitial);
        regModel.setRowCount(0);
        c.initialR.forEach((i, v) -> regModel.addRow(new Object[] {"R" + i, plain(v)}));
        c.initialF.forEach((i, v) -> regModel.addRow(new Object[] {"F" + i, plain(v)}));
        memModel.setRowCount(0);
        for (SimConfig.MemInit m : c.initialMemory) memModel.addRow(new Object[] {"" + m.address(), m.kind(), plain(m.value())});
        showProblems(new ArrayList<>());
    }

    private static String plain(double v) {
        return v == Math.rint(v) && Math.abs(v) < 1e15 ? Long.toString((long) v) : Double.toString(v);
    }

    /** Reads the form into a new configuration; problems are shown and nothing changes if a value is not a number. */
    private void applyChanges() {
        List<String> errors = new ArrayList<>();
        SimConfig c = new SimConfig();
        for (String k : Isa.LATENCY_KEYS) c.latencies.put(k, readInt("lat." + k, "Latency \"" + k + "\"", errors));
        for (String g : Isa.GROUPS) c.stations.put(g, readInt("st." + g, "Station count \"" + g + "\"", errors));
        c.queueSize = readInt("queue", "Instruction queue size", errors);
        c.cacheSize = readInt("cacheSize", "Cache size", errors);
        c.blockSize = readInt("blockSize", "Block size", errors);
        c.hitLatency = readInt("hitLatency", "Hit latency", errors);
        c.missPenalty = readInt("missPenalty", "Miss penalty", errors);
        c.memorySize = readInt("memorySize", "Memory size", errors);
        c.memorySeed = readInt("memorySeed", "Random seed", errors);
        c.maxCycles = readInt("maxCycles", "Cycle limit", errors);
        c.randomMemory = (String) fill.getSelectedItem();
        c.predictorInitial = predictor.getSelectedIndex();

        stopEditing();
        for (int r = 0; r < regModel.getRowCount(); r++) {
            String name = String.valueOf(regModel.getValueAt(r, 0)).trim().toUpperCase();
            String value = String.valueOf(regModel.getValueAt(r, 1)).trim();
            if (!name.matches("[RF]\\d{1,2}")) {
                errors.add("Register row " + (r + 1) + ": \"" + name + "\" is not a register name like R1 or F4");
                continue;
            }
            Double v = readNumber(value, "Register " + name, errors);
            if (v == null) continue;
            (name.charAt(0) == 'R' ? c.initialR : c.initialF).put(Integer.parseInt(name.substring(1)), v);
        }
        for (int r = 0; r < memModel.getRowCount(); r++) {
            Double addr = readNumber(String.valueOf(memModel.getValueAt(r, 0)).trim(), "Memory row " + (r + 1) + " address", errors);
            Double v = readNumber(String.valueOf(memModel.getValueAt(r, 2)).trim(), "Memory row " + (r + 1) + " value", errors);
            if (addr == null || v == null) continue;
            if (addr != Math.rint(addr)) {
                errors.add("Memory row " + (r + 1) + ": the address must be a whole number");
                continue;
            }
            c.initialMemory.add(new SimConfig.MemInit((long) (double) addr, String.valueOf(memModel.getValueAt(r, 1)), v));
        }
        if (!errors.isEmpty()) {
            showProblems(errors);
            return;
        }
        for (SimConfig.Issue i : c.validate()) errors.add(i.message());
        app.config = c;
        app.resetSimulation();
        showProblems(errors);
    }

    private void stopEditing() {
        // finish a cell that is still being typed in
        if (regs.isEditing()) regs.getCellEditor().stopCellEditing();
        if (mem.isEditing()) mem.getCellEditor().stopCellEditing();
    }

    private int readInt(String key, String label, List<String> errors) {
        String t = fields.get(key).getText().trim();
        try {
            return Integer.parseInt(t);
        } catch (NumberFormatException e) {
            errors.add(label + " must be a whole number");
            return 0;
        }
    }

    private static Double readNumber(String t, String label, List<String> errors) {
        try {
            double v = Double.parseDouble(t);
            if (Double.isNaN(v) || Double.isInfinite(v)) throw new NumberFormatException();
            return v;
        } catch (NumberFormatException e) {
            errors.add(label + ": \"" + t + "\" is not a number");
            return null;
        }
    }

    private void showProblems(List<String> errors) {
        if (errors.isEmpty()) problems.setText("✔ The configuration is valid.");
        else problems.setText("Problems (the simulation cannot start until they are fixed):\n• " + String.join("\n• ", errors));
    }

    /** The configuration cannot be changed while a simulation is loaded. */
    void refreshLock() {
        boolean locked = app.sim != null;
        apply.setEnabled(!locked);
        lockNote.setText(locked ? "  A simulation is loaded: press Reset on the Simulation page to change the configuration." : "");
    }
}
