package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Component;
import java.awt.FlowLayout;
import java.util.ArrayList;
import java.util.List;

import javax.swing.JButton;
import javax.swing.JComboBox;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JSpinner;
import javax.swing.JSplitPane;
import javax.swing.JTabbedPane;
import javax.swing.JTable;
import javax.swing.JTextArea;
import javax.swing.SpinnerNumberModel;
import javax.swing.SwingConstants;
import javax.swing.Timer;
import javax.swing.table.DefaultTableCellRenderer;
import javax.swing.table.DefaultTableModel;

import tomasulo.DynInst;
import tomasulo.Format;
import tomasulo.PipelineEngine;
import tomasulo.Predictor;
import tomasulo.RegisterFile;
import tomasulo.Simulator;
import tomasulo.TomasuloEngine;

/**
 * Simulation page: the controls (start, next/previous cycle, run, auto-play)
 * and the state at the end of the shown cycle.
 */
class SimulationPanel extends JPanel {
    private final Main app;

    // controls
    private final JComboBox<String> modeBox = new JComboBox<>(new String[] {"Tomasulo (out of order)", "Regular pipeline (in order)"});
    private final JButton startReset = new JButton("Start");
    private final JButton back = new JButton("◀ Previous cycle");
    private final JButton next = new JButton("Next cycle ▶");
    private final JButton play = new JButton("Play");
    private final JButton runAll = new JButton("Run to end");
    private final JComboBox<String> speed = new JComboBox<>(new String[] {"1 cycle/s", "2 cycles/s", "4 cycles/s", "8 cycles/s", "16 cycles/s"});
    private final JSpinner cycleBox = new JSpinner(new SpinnerNumberModel(0, 0, 100000, 1));
    private final JLabel status = new JLabel();
    private final Timer timer = new Timer(250, e -> tick());

    // views
    private final JTable statusTable = Ui.table("#", "Instruction", "Station", "Issue", "Execute", "Memory", "Write result", "Status", "Notes");
    private final JTable timeline = Ui.table("#", "Instruction");
    private final JTable unitsTable = Ui.table("Tag", "Busy", "Op", "Vj", "Vk", "Qj", "Qk", "A", "Status", "Left", "Instruction", "Note");
    private final JTable regTable = Ui.table("Reg", "Value", "Qi", "Reg", "Value", "Qi");
    private final JTable queueTable = Ui.table("#", "Instruction", "Fetched", "Prediction", "Issue stalls");
    private final JTextArea info = new JTextArea();
    private final JTextArea cycleLog = new JTextArea();
    private final JTextArea fullLog = new JTextArea();
    private final JLabel unitsTitle = new JLabel();
    private final JLabel queueTitle = new JLabel();
    private final JLabel infoTitle = new JLabel();
    private final JPanel queuePanel = new JPanel(new BorderLayout());

    SimulationPanel(Main app) {
        super(new BorderLayout());
        this.app = app;

        modeBox.addActionListener(e -> {
            String m = modeBox.getSelectedIndex() == 0 ? "tomasulo" : "pipeline";
            if (!m.equals(app.mode)) {
                app.mode = m;
                app.resetSimulation();
            }
        });
        startReset.addActionListener(e -> {
            if (app.sim == null) app.goToCycle(0);
            else app.resetSimulation();
        });
        back.addActionListener(e -> app.goToCycle(Math.max(0, app.sim.cycle - 1)));
        next.addActionListener(e -> app.goToCycle(app.sim == null ? 1 : app.sim.cycle + 1));
        runAll.addActionListener(e -> {
            stopTimer();
            app.goToCycle(Integer.MAX_VALUE);
        });
        play.addActionListener(e -> {
            if (timer.isRunning()) stopTimer();
            else {
                if (app.sim == null && !app.start()) return;
                timer.setDelay(1000 / (1 << speed.getSelectedIndex()));
                timer.start();
                play.setText("Pause");
            }
        });
        speed.setSelectedIndex(2);
        speed.addActionListener(e -> timer.setDelay(1000 / (1 << speed.getSelectedIndex())));
        JButton go = new JButton("Go");
        go.addActionListener(e -> app.goToCycle((Integer) cycleBox.getValue()));

        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT));
        bar.add(new JLabel("Mode:"));
        bar.add(modeBox);
        bar.add(startReset);
        bar.add(back);
        bar.add(next);
        bar.add(play);
        bar.add(speed);
        bar.add(runAll);
        bar.add(new JLabel("  Cycle:"));
        bar.add(cycleBox);
        bar.add(go);
        status.setFont(Ui.BOLD.deriveFont(14f));
        status.setBorder(javax.swing.BorderFactory.createEmptyBorder(0, 8, 4, 8));
        JPanel north = new JPanel(new BorderLayout());
        north.add(bar, BorderLayout.NORTH);
        north.add(status, BorderLayout.SOUTH);

        for (JTextArea t : new JTextArea[] {info, cycleLog, fullLog}) {
            t.setEditable(false);
            t.setFont(Ui.MONO);
        }
        statusTable.setAutoResizeMode(JTable.AUTO_RESIZE_OFF);
        unitsTable.setAutoResizeMode(JTable.AUTO_RESIZE_OFF);
        Ui.widths(statusTable, 35, 170, 65, 70, 80, 80, 95, 110, 330);
        Ui.colorRowsBy(statusTable, 7, SimulationPanel::statusColor);
        Ui.colorRowsBy(unitsTable, 8, SimulationPanel::statusColor);
        Ui.widths(regTable, 40, 120, 60, 40, 120, 60);
        timeline.setAutoResizeMode(JTable.AUTO_RESIZE_OFF);
        timeline.setDefaultRenderer(Object.class, new TimelineRenderer());

        JPanel unitsPanel = new JPanel(new BorderLayout());
        unitsTitle.setFont(Ui.BOLD);
        unitsPanel.add(unitsTitle, BorderLayout.NORTH);
        unitsPanel.add(new JScrollPane(unitsTable), BorderLayout.CENTER);
        queueTitle.setFont(Ui.BOLD);
        queuePanel.add(queueTitle, BorderLayout.NORTH);
        queuePanel.add(new JScrollPane(queueTable), BorderLayout.CENTER);
        JPanel infoPanel = new JPanel(new BorderLayout());
        infoTitle.setFont(Ui.BOLD);
        infoPanel.add(infoTitle, BorderLayout.NORTH);
        infoPanel.add(new JScrollPane(info), BorderLayout.CENTER);
        JSplitPane rightBottom = new JSplitPane(JSplitPane.VERTICAL_SPLIT, queuePanel, infoPanel);
        rightBottom.setResizeWeight(0.5);

        JSplitPane top = new JSplitPane(JSplitPane.HORIZONTAL_SPLIT, Ui.section("Instruction status", statusTable), Ui.section("Register file (value · Qi = producer)", regTable));
        top.setResizeWeight(0.68);
        JSplitPane bottom = new JSplitPane(JSplitPane.HORIZONTAL_SPLIT, unitsPanel, rightBottom);
        bottom.setResizeWeight(0.68);
        JSplitPane main = new JSplitPane(JSplitPane.VERTICAL_SPLIT, top, bottom);
        main.setResizeWeight(0.5);
        JSplitPane withLog = new JSplitPane(JSplitPane.VERTICAL_SPLIT, main, Ui.section("What happened in this cycle", new JScrollPane(cycleLog)));
        withLog.setResizeWeight(0.82);

        JTabbedPane views = new JTabbedPane();
        views.addTab("Overview", withLog);
        views.addTab("Timeline (cycle by cycle)", Ui.section("Each column is a cycle. IS issue · EX execute · M memory/cache · WB write result · C store commit · s stall · w waiting · X flushed", timeline));
        views.addTab("Event log", new JScrollPane(fullLog));

        add(north, BorderLayout.NORTH);
        add(views, BorderLayout.CENTER);
    }

    void stopTimer() {
        timer.stop();
        play.setText("Play");
    }

    private void tick() {
        if (app.sim == null || app.sim.done) {
            stopTimer();
            return;
        }
        app.goToCycle(app.sim.cycle + 1);
        if (app.sim.done) stopTimer();
    }

    static Color statusColor(String s) {
        if (s.startsWith("done") || s.equals("free")) return null;
        if (s.startsWith("flushed")) return Ui.RED;
        if (s.startsWith("executing")) return Ui.BLUE;
        if (s.startsWith("memory")) return Ui.PURPLE;
        if (s.startsWith("result") || s.startsWith("completed")) return Ui.GREEN;
        if (s.startsWith("waiting") || s.startsWith("ready")) return Ui.YELLOW;
        return null;
    }

    /** "5", "5–7" or "5…" (still running) for a cycle range. */
    private static String range(int a, int b, int now) {
        if (a == DynInst.NONE) return "—";
        if (b == DynInst.NONE || b > now) return a + "…";
        return a == b ? Integer.toString(a) : a + "–" + b;
    }

    private static String one(int v) {
        return v == DynInst.NONE ? "—" : Integer.toString(v);
    }

    private static String statusText(DynInst i, boolean tomasulo) {
        return switch (i.state) {
            case "waiting" -> tomasulo ? "waiting" : "in pipeline";
            case "executing" -> "executing";
            case "memory" -> "memory access";
            case "completed" -> i.cls.equals("store") ? "completed" : "result ready";
            case "finished" -> "done";
            default -> "flushed (wrong path)";
        };
    }

    void refresh() {
        Simulator sim = app.sim;
        boolean tomasulo = app.mode.equals("tomasulo");
        modeBox.setSelectedIndex(tomasulo ? 0 : 1);
        modeBox.setEnabled(sim == null);
        queuePanel.setVisible(tomasulo); // the regular pipeline has no instruction queue
        infoTitle.setText(tomasulo ? " CDB, memory ports, branch predictor" : " Forwarding, stalls, branch predictor");
        startReset.setText(sim == null ? "Start" : "Reset");
        back.setEnabled(sim != null && sim.cycle > 0);
        next.setEnabled(sim == null || !sim.done);
        runAll.setEnabled(sim == null || !sim.done);
        if (sim != null) cycleBox.setValue(sim.cycle);
        if (sim == null) status.setText(app.programName + " · not started (press Start or Next cycle)");
        else if (!sim.done) status.setText(app.programName + " · cycle " + sim.cycle);
        else if ("completed".equals(sim.haltReason)) status.setText(app.programName + " · completed in " + sim.cycle + " cycles");
        else status.setText(app.programName + " · stopped at cycle " + sim.cycle + ": " + sim.error);

        statusTable.getColumnModel().getColumn(2).setHeaderValue(tomasulo ? "Station" : "IF");
        statusTable.getColumnModel().getColumn(3).setHeaderValue(tomasulo ? "Issue" : "EX start");
        statusTable.getColumnModel().getColumn(6).setHeaderValue(tomasulo ? "Write result" : "WB");
        statusTable.getTableHeader().repaint();

        if (sim == null) {
            for (JTable t : new JTable[] {statusTable, unitsTable, regTable, queueTable}) Ui.setRows(t, List.of());
            ((DefaultTableModel) timeline.getModel()).setColumnCount(2);
            Ui.setRows(timeline, List.of());
            info.setText("");
            cycleLog.setText("Press Start (or Next cycle) to begin.\nThe program and configuration are checked first.");
            fullLog.setText("");
            unitsTitle.setText(tomasulo ? " Reservation stations & load/store buffers" : " Pipeline stages");
            queueTitle.setText(tomasulo ? " Instruction queue" : " Pipeline");
            return;
        }
        int now = sim.cycle;

        // instruction status
        List<Object[]> rows = new ArrayList<>();
        for (DynInst i : sim.insts) {
            List<String> notes = new ArrayList<>();
            if (i.memStart != DynInst.NONE && i.cacheHit != null && i.isMemory()) notes.add(i.cacheHit ? "cache hit" : "cache miss");
            if (i.hasAddress) notes.add("addr " + Format.number(i.address));
            if (i.cls.equals("branch")) {
                notes.add("pred " + (Boolean.TRUE.equals(i.predictedTaken) ? "T" : "NT"));
                if (i.actualTaken != null) notes.add("actual " + (i.actualTaken ? "T" : "NT"));
            }
            if (i.stallCycles > 0) notes.add((tomasulo ? "issue stall " : "stalled ") + i.stallCycles + "c");
            boolean memOp = i.isMemory();
            rows.add(new Object[] {
                i.id, i.text, tomasulo ? i.tag : one(i.fetchCycle), one(i.issueCycle),
                tomasulo && memOp ? "—" : range(i.execStart, i.execEnd, now),
                !tomasulo && !memOp ? one(i.memStart) : range(i.memStart, i.memEnd, now),
                one(i.writeCycle), statusText(i, tomasulo), String.join(" · ", notes)});
        }
        Ui.setRows(statusTable, rows);
        if (!rows.isEmpty()) statusTable.scrollRectToVisible(statusTable.getCellRect(rows.size() - 1, 0, true));

        refreshTimeline(sim);
        refreshRegisters(sim);
        if (sim instanceof TomasuloEngine t) refreshTomasulo(t);
        else refreshPipeline((PipelineEngine) sim);

        StringBuilder log = new StringBuilder();
        StringBuilder all = new StringBuilder();
        for (Simulator.Event e : sim.events) {
            String line = String.format("[%4d] %-12s %s%n", e.cycle(), e.type(), e.message());
            all.append(line);
            if (e.cycle() == now) log.append(line);
        }
        cycleLog.setText(log.length() == 0 ? "Nothing happened in cycle " + now + "." : log.toString());
        cycleLog.setCaretPosition(0);
        fullLog.setText(all.toString());
    }

    private void refreshRegisters(Simulator sim) {
        List<Object[]> rows = new ArrayList<>();
        RegisterFile r = sim.regs;
        for (int i = 0; i < 32; i++) {
            rows.add(new Object[] {"R" + i, Format.num(r.R[i].value), r.R[i].qi == null ? "" : r.R[i].qi,
                "F" + i, Format.num(r.F[i].value), r.F[i].qi == null ? "" : r.F[i].qi});
        }
        Ui.setRows(regTable, rows);
    }

    private void refreshTomasulo(TomasuloEngine t) {
        unitsTitle.setText(" Reservation stations & load/store buffers (state at the end of cycle " + t.cycle + ")");
        setColumns(unitsTable, "Tag", "Busy", "Op", "Vj", "Vk", "Qj", "Qk", "A", "Status", "Left", "Instruction", "Note");
        List<Object[]> rows = new ArrayList<>();
        for (List<TomasuloEngine.Station> group : t.stations.values()) {
            for (TomasuloEngine.Station e : group) {
                rows.add(new Object[] {e.tag, e.busy ? "yes" : "no", e.op == null ? "" : e.op, e.vj == null ? "" : Format.num(e.vj), e.vk == null ? "" : Format.num(e.vk),
                    e.qj == null ? "" : e.qj, e.qk == null ? "" : e.qk, e.a == null ? "" : Format.number(e.a), e.status,
                    e.remaining == null ? "" : e.remaining, e.instId == null ? "" : "#" + e.instId + " " + e.text, e.note == null ? "" : e.note});
            }
        }
        Ui.setRows(unitsTable, rows);
        Ui.widths(unitsTable, 60, 40, 55, 75, 75, 55, 55, 40, 85, 40, 180, 420);

        queueTitle.setText(" Instruction queue (" + t.queue.size() + "/" + t.config.queueSize + ")");
        List<Object[]> q = new ArrayList<>();
        for (TomasuloEngine.QueueEntry e : t.queue) {
            q.add(new Object[] {e.fetchId, e.text, e.fetchedCycle, e.predictedTaken == null ? "" : e.predictedTaken ? "taken" : "not taken",
                e.stalls.isEmpty() ? "" : e.stalls.size() + " (" + e.stalls.get(e.stalls.size() - 1)[1] + ")"});
        }
        Ui.setRows(queueTable, q);

        StringBuilder sb = new StringBuilder();
        if (t.cdb == null) sb.append("CDB: idle in this cycle\n");
        else {
            sb.append("CDB: ").append(t.cdb.tag()).append(" = ").append(Format.num(t.cdb.value())).append("  (#").append(t.cdb.instId()).append(" ").append(t.cdb.text()).append(")\n");
            for (DynInst w : t.cdb.waiting()) sb.append("     waiting for the CDB: #").append(w.id).append(" ").append(w.text).append('\n');
        }
        List<DynInst> ports = t.activeAccesses(t.cycle);
        sb.append("\nMemory ports: ").append(ports.size()).append("/2 busy (two accesses must use different blocks)\n");
        for (DynInst p : ports) {
            sb.append("  #").append(p.id).append(" ").append(p.text).append(" at ").append(Format.hex(p.address)).append(", cycles ").append(p.memStart).append('-')
                    .append(p.memEnd).append(Boolean.TRUE.equals(p.cacheHit) ? " (hit)" : " (miss)").append('\n');
        }
        appendPredictor(sb, t.predictor, t.config.predictorInitial);
        info.setText(sb.toString());
    }

    private void refreshPipeline(PipelineEngine p) {
        unitsTitle.setText(" Pipeline stages (forwarding on, pipelined FP units) at cycle " + p.cycle);
        setColumns(unitsTable, "Stage", "#", "Instruction", "Unit", "Left", "Stalled", "Note");
        List<Object[]> rows = new ArrayList<>();
        for (String st : new String[] {"IF", "ID", "EX", "MEM", "WB"}) {
            boolean any = false;
            for (PipelineEngine.Slot s : p.flight) {
                if (!s.stage.equals(st)) continue;
                any = true;
                rows.add(new Object[] {st, "#" + s.inst.id, s.inst.text, st.equals("EX") ? s.unit : "", s.left - 1, s.stalled ? "stalled" : "", s.note == null ? "" : s.note});
            }
            if (!any) rows.add(new Object[] {st, "", "(empty)", "", "", "", ""});
        }
        Ui.setRows(unitsTable, rows);
        Ui.widths(unitsTable, 55, 45, 180, 75, 45, 65, 600);
        queueTitle.setText(" Regular pipeline: IF → ID → EX → MEM → WB");
        Ui.setRows(queueTable, List.of());
        StringBuilder sb = new StringBuilder();
        Simulator.Stats st = p.stats();
        sb.append("Forwarded operands so far: ").append(st.forwards).append('\n');
        sb.append("Stall cycles so far: ").append(st.stallCycles).append('\n');
        appendPredictor(sb, p.predictor, p.config.predictorInitial);
        info.setText(sb.toString());
    }

    private static void appendPredictor(StringBuilder sb, Predictor p, int initial) {
        sb.append("\n2-bit branch predictor (one counter, starts at ").append(Format.bits(initial)).append(")\n");
        sb.append("  state ").append(Format.bits(p.counter)).append(" = ").append(Predictor.STATE_NAMES[p.counter])
                .append(" → predicts ").append(p.predict() ? "TAKEN" : "NOT TAKEN").append('\n');
        sb.append("  branches resolved: ").append(p.predictions).append(", mispredicted: ").append(p.mispredictions).append('\n');
        if (p.lastTransition != null) {
            sb.append("  last update in cycle ").append(p.lastTransition[2]).append(": ").append(Format.bits(p.lastTransition[0])).append(" → ")
                    .append(Format.bits(p.lastTransition[1])).append(p.lastOutcome ? " (taken)" : " (not taken)").append('\n');
        }
    }

    private static void setColumns(JTable t, String... names) {
        DefaultTableModel m = (DefaultTableModel) t.getModel();
        if (m.getColumnCount() == names.length && m.getColumnName(0).equals(names[0])) return;
        m.setColumnIdentifiers(names);
    }

    /** One row per instruction, one column per cycle, with a short code for what it did. */
    private void refreshTimeline(Simulator sim) {
        int cycles = sim.cycle;
        String[] cols = new String[cycles + 2];
        cols[0] = "#";
        cols[1] = "Instruction";
        for (int c = 1; c <= cycles; c++) cols[c + 1] = Integer.toString(c);
        List<Object[]> rows = new ArrayList<>();
        for (DynInst i : sim.insts) {
            Object[] row = new Object[cycles + 2];
            row[0] = i.id;
            row[1] = i.text;
            for (DynInst.Phase p : i.phases) if (p.cycle >= 1 && p.cycle <= cycles) row[p.cycle + 1] = code(p);
            rows.add(row);
        }
        DefaultTableModel m = (DefaultTableModel) timeline.getModel();
        m.setDataVector(rows.toArray(new Object[0][]), cols);
        timeline.getColumnModel().getColumn(0).setPreferredWidth(35);
        timeline.getColumnModel().getColumn(1).setPreferredWidth(170);
        for (int c = 2; c < cols.length; c++) timeline.getColumnModel().getColumn(c).setPreferredWidth(38);
    }

    private static String code(DynInst.Phase p) {
        return switch (p.kind) {
            case "stall-issue", "stall" -> "s";
            case "issue" -> "IS";
            case "wait-operands", "wait-branch", "mem-wait", "wait-cdb" -> "w";
            case "mem" -> "M";
            case "exec" -> "EX";
            case "write" -> "WB";
            case "commit" -> "C";
            case "flushed" -> "X";
            case "EX" -> p.detail == null ? "EX" : p.detail;
            default -> p.kind; // IF, ID, MEM, WB
        };
    }

    /** Colours the timeline cells by their code. */
    private static class TimelineRenderer extends DefaultTableCellRenderer {
        @Override
        public Component getTableCellRendererComponent(JTable t, Object value, boolean sel, boolean focus, int row, int col) {
            Component c = super.getTableCellRendererComponent(t, value, sel, focus, row, col);
            setHorizontalAlignment(col < 2 ? SwingConstants.LEFT : SwingConstants.CENTER);
            String v = value == null ? "" : value.toString();
            Color bg = null;
            if (col >= 2) {
                if (v.equals("s") || v.equals("w")) bg = Ui.YELLOW;
                else if (v.equals("X")) bg = Ui.RED;
                else if (v.equals("IS") || v.equals("IF") || v.equals("ID")) bg = Ui.GREY;
                else if (v.equals("M") || v.equals("MEM")) bg = Ui.PURPLE;
                else if (v.equals("WB") || v.equals("C")) bg = Ui.GREEN;
                else if (!v.isEmpty()) bg = Ui.BLUE;
            }
            if (!sel) c.setBackground(bg == null ? Color.WHITE : bg);
            return c;
        }
    }
}
