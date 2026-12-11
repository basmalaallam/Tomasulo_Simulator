package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.CardLayout;
import java.awt.Color;
import java.awt.Dimension;
import java.awt.GridBagConstraints;
import java.awt.GridBagLayout;
import java.awt.GridLayout;
import java.awt.Insets;
import java.util.ArrayList;
import java.util.List;

import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.JComboBox;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JSlider;
import javax.swing.JSpinner;
import javax.swing.JTable;
import javax.swing.SpinnerNumberModel;
import javax.swing.SwingConstants;
import javax.swing.Timer;
import javax.swing.table.DefaultTableModel;

import tomasulo.DynInst;
import tomasulo.Format;
import tomasulo.Isa;
import tomasulo.Parser;
import tomasulo.PipelineEngine;
import tomasulo.Predictor;
import tomasulo.Program;
import tomasulo.RegisterFile;
import tomasulo.Simulator;
import tomasulo.TomasuloEngine;

/**
 * Simulator workspace (same layout as the web page): the control bar, the
 * KPI tiles, the timing table, the stations (or pipeline stages) and, on the
 * right, the instruction queue, CDB, memory ports, branch predictor,
 * registers and event log. Everything shows the state at the end of the
 * current cycle.
 */
class SimulationPanel extends JPanel {
    private final Main app;

    // ---------------------------------------------------------------- control bar
    private final Ui.Seg modeSeg = new Ui.Seg("Tomasulo", "Regular pipeline");
    private final Ui.Btn startReset = new Ui.Btn("Start", false);
    private final Ui.Btn back = new Ui.Btn("◄", false);
    private final Ui.Btn play = new Ui.Btn("►  Run", false);
    private final Ui.Btn next = new Ui.Btn("Next cycle  ►", true);
    private final Ui.Btn runAll = new Ui.Btn("To end  ►►", false);
    private final JComboBox<String> speed = new JComboBox<>(new String[] {"1 cycle/s", "2 cycles/s", "4 cycles/s", "8 cycles/s", "16 cycles/s", "32 cycles/s"});
    private final JSlider slider = new JSlider(0, 1, 0);
    private final JSpinner cycleBox = new JSpinner(new SpinnerNumberModel(0, 0, 100000, 1));
    private final JLabel lastLabel = Ui.label("/ 0", Ui.MONO, Ui.TEXT3);
    private final Timer timer = new Timer(250, e -> tick());
    /** The furthest cycle reached since Start (the slider goes up to it). */
    private int furthest;
    /** true while refresh() moves the slider / spinner (so they do not jump to a cycle themselves). */
    private boolean updating;

    // ---------------------------------------------------------------- KPI tiles
    private final Ui.Kpi kCycle = new Ui.Kpi("Cycle");
    private final Ui.Kpi kDone = new Ui.Kpi("Completed");
    private final Ui.Kpi kCpi = new Ui.Kpi("CPI");
    private final Ui.Kpi kStalled = new Ui.Kpi("Stalled now");
    private final Ui.Kpi kCache = new Ui.Kpi("Cache");
    private final Ui.Kpi kBranch = new Ui.Kpi("Branches");
    private final JLabel halted = Ui.label("", Ui.UI, Ui.TEXT);

    // ---------------------------------------------------------------- tables and texts
    private final JTable programTable = Ui.table("Label", "Instruction", "Unit", "Latency");
    private final JLabel readyText = Ui.label("", Ui.UI, Ui.TEXT2);
    private final Ui.Card programCard = new Ui.Card("Program", "");
    private final Ui.Tabs viewTabs = new Ui.Tabs("Timing table", "Issue / Execute / Write table");
    private final JTable timing = Ui.table("1");
    /** The instruction names, fixed on the left of the timing table while the cycles scroll. */
    private final JTable timingNames = Ui.table("Instruction");
    private final JScrollPane timingScroll = Ui.scroll(timing);
    private final JLabel timingLegend = Ui.label("", Ui.SMALL, Ui.TEXT3);
    private final JTable statusTable = Ui.table("#", "Instruction", "Station", "Issue", "Execute", "Memory", "Write result", "Status", "Notes");
    private final JScrollPane statusScroll = Ui.scroll(statusTable);
    private final Ui.Card unitsCard = new Ui.Card("Reservation stations & buffers", "");
    private final JTable unitsTable = Ui.table("Tag");
    private final Ui.Card queueCard = new Ui.Card("Instruction queue", "");
    private final JTable queueTable = Ui.table("", "#", "Instruction", "Prediction");
    private final JLabel queueNote = Ui.label(" ", Ui.SMALL, Ui.TEXT3);
    private final Ui.Card cdbCard = new Ui.Card("Common Data Bus", "1 bus · the oldest ready instruction publishes first");
    private final JLabel cdbText = Ui.label("", Ui.UI, Ui.TEXT2);
    private final Ui.Card portsCard = new Ui.Card("Memory ports", "");
    private final JLabel portsText = Ui.label("", Ui.UI, Ui.TEXT2);
    private final Ui.Card predictorCard = new Ui.Card("Branch predictor", "one 2-bit counter");
    private final JLabel[] predictorStates = new JLabel[4];
    private final JLabel predictorText = Ui.label("", Ui.UI, Ui.TEXT2);
    private final Ui.Tabs regTabs = new Ui.Tabs("FP registers", "Integer registers");
    private final JTable regTable = Ui.table("Reg", "Value", "Qi");
    private final Ui.Card logCard = new Ui.Card("Event log", "");
    private final JTable logTable = Ui.table("Cycle", "Type", "Message");
    private final JScrollPane logScroll = Ui.scroll(logTable);

    private final CardLayout views = new CardLayout();
    private final JPanel viewArea = new JPanel(views);
    private final CardLayout tableViews = new CardLayout();
    private final JPanel tableArea = new JPanel(tableViews);

    SimulationPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        setOpaque(false);

        JPanel content = Ui.column();
        content.add(controlBar());
        content.add(Box.createVerticalStrut(14));
        viewArea.setOpaque(false);
        viewArea.add(readyView(), "ready");
        viewArea.add(runningView(), "running");
        content.add(viewArea);
        add(Ui.page("Simulator workspace", "Cycle-by-cycle view of the processor. Every table and log entry is produced by the simulation engine.", content), BorderLayout.CENTER);
        setupTables();
    }

    // ================================================================= building the page

    private JComponent controlBar() {
        modeSeg.options[0].addActionListener(e -> setMode("tomasulo"));
        modeSeg.options[1].addActionListener(e -> setMode("pipeline"));
        startReset.addActionListener(e -> {
            if (app.sim == null) app.goToCycle(0);
            else app.resetSimulation();
        });
        back.setToolTipText("Previous cycle (←)");
        back.addActionListener(e -> stepKey(-1));
        next.setToolTipText("Next cycle (→)");
        next.addActionListener(e -> stepKey(+1));
        play.setToolTipText("Run automatically (Space)");
        play.addActionListener(e -> togglePlay());
        runAll.setToolTipText("Run until the program completes (or hits the cycle limit)");
        runAll.addActionListener(e -> {
            stopTimer();
            app.goToCycle(Integer.MAX_VALUE);
        });
        speed.setSelectedIndex(2);
        speed.setMaximumRowCount(6);
        speed.addActionListener(e -> timer.setDelay(1000 / (1 << speed.getSelectedIndex())));
        slider.setOpaque(false);
        slider.setPreferredSize(new Dimension(170, 24));
        slider.addChangeListener(e -> {
            if (!updating && !slider.getValueIsAdjusting() && app.sim != null) app.goToCycle(slider.getValue());
        });
        cycleBox.setPreferredSize(new Dimension(72, 30));
        cycleBox.setFont(Ui.MONO);
        cycleBox.addChangeListener(e -> {
            if (!updating && app.sim != null) app.goToCycle((Integer) cycleBox.getValue());
        });

        JPanel row = Ui.row(8);
        row.add(modeSeg);
        row.add(startReset);
        row.add(Box.createHorizontalStrut(6));
        row.add(back);
        row.add(play);
        row.add(next);
        row.add(runAll);
        row.add(Box.createHorizontalStrut(6));
        row.add(speed);
        row.add(Box.createHorizontalStrut(6));
        row.add(Ui.label("Cycle", Ui.SMALL, Ui.TEXT3));
        row.add(slider);
        row.add(cycleBox);
        row.add(lastLabel);
        JPanel centred = new JPanel(new BorderLayout());
        centred.setOpaque(false);
        centred.setBorder(BorderFactory.createEmptyBorder(9, 6, 9, 6));
        centred.add(row);
        return new Ui.Card(null, null).body(centred, false);
    }

    /** Before Start: the program and a summary of the settings. */
    private JComponent readyView() {
        Ui.Btn edit = new Ui.Btn("Edit", false);
        edit.addActionListener(e -> app.show(app.programPanel));
        programCard.actions.add(edit);
        programCard.body(Ui.flush(programTable), false);
        Ui.mono(programTable, 0, 1);
        Ui.cellStyle(programTable, (cell, t, row, col, text) -> {
            if (col == 0) cell.setForeground(Ui.ORANGE);
            if (col == 3 && text.equals("cache")) cell.setForeground(Ui.TEAL);
            if (col == 2) cell.setForeground(Ui.TEXT2);
        });
        Ui.widths(programTable, 80, 220, 160, 80);

        Ui.Btn go = new Ui.Btn("►  Start simulation", true);
        go.addActionListener(e -> app.goToCycle(0));
        JPanel ready = Ui.column();
        ready.add(readyText);
        ready.add(Box.createVerticalStrut(14));
        ready.add(go);
        Ui.Card readyCard = Ui.card("Ready to simulate", null, ready, true);

        JPanel grid = new JPanel(new GridBagLayout());
        grid.setOpaque(false);
        place(grid, programCard, readyCard);
        return grid;
    }

    /** After Start: KPI tiles, then the two-column workspace. */
    private JComponent runningView() {
        JPanel kpis = new JPanel(new GridLayout(1, 6, 10, 0));
        kpis.setOpaque(false);
        for (Ui.Kpi k : new Ui.Kpi[] {kCycle, kDone, kCpi, kStalled, kCache, kBranch}) kpis.add(k);

        halted.setOpaque(true);
        halted.setBackground(Ui.soft(Ui.RED));
        halted.setBorder(BorderFactory.createEmptyBorder(10, 12, 10, 12));

        // left column: timing table / status table, then the stations
        tableArea.setOpaque(false);
        JPanel timingBox = new JPanel(new BorderLayout());
        timingBox.setOpaque(false);
        timingBox.add(timingScroll, BorderLayout.CENTER);
        timingLegend.setBorder(BorderFactory.createEmptyBorder(6, 12, 2, 12));
        timingBox.add(timingLegend, BorderLayout.SOUTH);
        tableArea.add(timingBox, "timing");
        tableArea.add(statusScroll, "status");
        viewTabs.options[0].addActionListener(e -> tableViews.show(tableArea, "timing"));
        viewTabs.options[1].addActionListener(e -> tableViews.show(tableArea, "status"));
        JPanel tablesCard = new Ui.Card(null, null);
        tablesCard.add(viewTabs, BorderLayout.NORTH);
        tablesCard.add(tableArea, BorderLayout.CENTER);
        unitsCard.body(Ui.flush(unitsTable), false);
        JPanel left = Ui.column();
        left.add(tablesCard);
        left.add(Box.createVerticalStrut(14));
        left.add(unitsCard);

        // right column
        JPanel queueBox = new JPanel(new BorderLayout());
        queueBox.setOpaque(false);
        queueBox.add(Ui.flush(queueTable), BorderLayout.CENTER);
        queueNote.setBorder(BorderFactory.createEmptyBorder(6, 12, 2, 12));
        queueBox.add(queueNote, BorderLayout.SOUTH);
        queueCard.body(queueBox, false);
        cdbCard.body(cdbText, true);
        portsCard.body(portsText, true);
        JPanel states = new JPanel(new GridLayout(1, 4, 6, 0));
        states.setOpaque(false);
        for (int s = 0; s < 4; s++) {
            predictorStates[s] = new Ui.Badge(Format.bits(s), null);
            predictorStates[s].setHorizontalAlignment(SwingConstants.CENTER);
            predictorStates[s].setFont(Ui.MONO.deriveFont(13f));
            states.add(predictorStates[s]);
        }
        JPanel pred = Ui.column();
        pred.add(states);
        pred.add(Box.createVerticalStrut(10));
        pred.add(predictorText);
        predictorCard.body(pred, true);
        regTabs.options[0].addActionListener(e -> refresh());
        regTabs.options[1].addActionListener(e -> refresh());
        Ui.Card regCard = new Ui.Card(null, null);
        regCard.add(regTabs, BorderLayout.NORTH);
        regCard.add(Ui.scrollTable(regTable, 330), BorderLayout.CENTER);
        logScroll.setPreferredSize(new Dimension(100, 300));
        logCard.body(logScroll, false);

        JPanel right = Ui.column();
        for (JComponent c : new JComponent[] {queueCard, cdbCard, portsCard, predictorCard, regCard, logCard}) {
            right.add(c);
            right.add(Box.createVerticalStrut(14));
        }

        JPanel grid = new JPanel(new GridBagLayout());
        grid.setOpaque(false);
        place(grid, left, right);

        JPanel all = Ui.column();
        all.add(kpis);
        all.add(Box.createVerticalStrut(14));
        all.add(halted);
        all.add(grid);
        return all;
    }

    /** Two columns: the left one takes the free width, the right one is 380 pixels wide (web: .workspace-grid). */
    private static void place(JPanel grid, JComponent left, JComponent right) {
        GridBagConstraints g = new GridBagConstraints();
        g.gridy = 0;
        g.anchor = GridBagConstraints.NORTH;
        g.fill = GridBagConstraints.HORIZONTAL;
        g.weightx = 1;
        g.weighty = 1;
        g.insets = new Insets(0, 0, 0, 14);
        // the left column takes the free width (it never asks for more, so tables do not collapse)
        JPanel free = new JPanel(new BorderLayout()) {
            @Override
            public Dimension getPreferredSize() {
                return new Dimension(0, super.getPreferredSize().height);
            }

            @Override
            public Dimension getMinimumSize() {
                return getPreferredSize();
            }
        };
        free.setOpaque(false);
        free.add(left, BorderLayout.NORTH);
        grid.add(free, g);
        g.weightx = 0;
        g.insets = new Insets(0, 0, 0, 0);
        right.setPreferredSize(null);
        JPanel fixed = new JPanel(new BorderLayout()) {
            @Override
            public Dimension getPreferredSize() {
                return new Dimension(380, super.getPreferredSize().height);
            }
        };
        fixed.setOpaque(false);
        fixed.add(right, BorderLayout.NORTH);
        grid.add(fixed, g);
    }

    /** Fonts, widths and colours of every table on the page. */
    private void setupTables() {
        timing.setAutoResizeMode(JTable.AUTO_RESIZE_OFF);
        timing.setRowHeight(28);
        timing.putClientProperty("centerFrom", 0);
        timingNames.setRowHeight(28);
        timingNames.setAutoResizeMode(JTable.AUTO_RESIZE_OFF);
        timingNames.getColumnModel().getColumn(0).setPreferredWidth(200);
        timingNames.setPreferredScrollableViewportSize(new Dimension(200, 100));
        timingNames.setFillsViewportHeight(true);
        Ui.mono(timingNames, 0);
        Ui.cellStyle(timingNames, (cell, t, row, col, text) -> {
            if (text.endsWith("(wrong path)")) cell.setForeground(Ui.TEXT3);
        });
        timingScroll.setRowHeaderView(timingNames);
        timingScroll.getRowHeader().setBackground(Ui.SURFACE);
        timingScroll.setCorner(JScrollPane.UPPER_LEFT_CORNER, timingNames.getTableHeader());
        Ui.cellStyle(timing, (cell, t, row, col, text) -> {
            cell.setHorizontalAlignment(SwingConstants.CENTER);
            cell.setBorder(BorderFactory.createMatteBorder(0, 1, 0, 0, Ui.BORDER));
            cell.setFont(Ui.MONO.deriveFont(java.awt.Font.BOLD, 11.5f));
            cell.setForeground(codeColor(text));
            if (text.equals("s")) cell.setBackground(Ui.soft(Ui.AMBER));
            else if (app.sim != null && col == app.sim.cycle - 1) cell.setBackground(Ui.mix(Ui.ACCENT, Ui.SURFACE, 0.07));
        });

        Ui.mono(statusTable, 1);
        statusTable.setAutoResizeMode(JTable.AUTO_RESIZE_LAST_COLUMN);
        Ui.cellStyle(statusTable, (cell, t, row, col, text) -> {
            if (col == 7) Ui.dot(cell, statusColor(text));
            else if (col == 8) cell.setForeground(Ui.TEXT2);
            else if (text.equals("—")) cell.setForeground(Ui.TEXT3);
            if (String.valueOf(t.getValueAt(row, 7)).startsWith("flushed") && col != 7) cell.setForeground(Ui.TEXT3);
        });

        unitsTable.putClientProperty("padding", 6);
        Ui.cellStyle(unitsTable, (cell, t, row, col, text) -> {
            String name = t.getColumnName(col);
            boolean empty = String.valueOf(t.getValueAt(row, 1)).equals("free") && t.getColumnName(1).equals("Status") || text.equals("(empty)");
            if (name.equals("Status") && !text.isEmpty()) Ui.dot(cell, statusColor(text));
            else if (empty) cell.setForeground(Ui.TEXT3);
            else if ((name.equals("Qj") || name.equals("Qk")) && !text.isEmpty()) {
                cell.setFont(Ui.MONO.deriveFont(java.awt.Font.BOLD));
                cell.setForeground(Ui.AMBER);
            } else if (name.equals("Why") || name.equals("Note")) cell.setForeground(Ui.TEXT2);
            else if (name.equals("Stalled") && !text.isEmpty()) cell.setForeground(Ui.AMBER);
            if (text.equals("—")) cell.setForeground(Ui.TEXT3);
        });

        Ui.mono(queueTable, 1, 2);
        Ui.widths(queueTable, 50, 40, 180, 80);
        Ui.cellStyle(queueTable, (cell, t, row, col, text) -> {
            if (col == 0) {
                cell.setForeground(row == 0 ? Ui.ACCENT : Ui.TEXT3);
                cell.setFont(Ui.BOLD.deriveFont(11.5f));
            }
            if (col == 1) cell.setForeground(Ui.TEXT3);
            if (col == 3) cell.setForeground(text.contains("T") && !text.contains("NT") ? Ui.PURPLE : Ui.TEXT2);
        });

        Ui.mono(regTable, 0, 1, 2);
        regTable.setRowHeight(26);
        Ui.cellStyle(regTable, (cell, t, row, col, text) -> {
            if (col == 0) cell.setForeground(Ui.TEXT3);
            if (col == 2) {
                cell.setForeground(Ui.AMBER);
                cell.setFont(Ui.MONO.deriveFont(java.awt.Font.BOLD));
            }
        });

        Ui.mono(logTable, 0);
        logTable.setRowHeight(26);
        Ui.widths(logTable, 48, 96, 210);
        logTable.setAutoResizeMode(JTable.AUTO_RESIZE_LAST_COLUMN);
        Ui.cellStyle(logTable, (cell, t, row, col, text) -> {
            boolean now = app.sim != null && String.valueOf(t.getValueAt(row, 0)).equals("c" + app.sim.cycle);
            cell.setForeground(col == 0 ? (now ? Ui.ACCENT : Ui.TEXT3) : col == 1 ? Ui.TEXT3 : now ? Ui.TEXT : Ui.TEXT2);
            if (col == 1) cell.setFont(Ui.SMALL);
            if (now) cell.setBackground(Ui.mix(Ui.ACCENT, Ui.SURFACE, 0.06));
        });
    }

    // ================================================================= actions

    private void setMode(String m) {
        if (!m.equals(app.mode)) {
            app.mode = m;
            app.resetSimulation();
        }
    }

    /** One cycle forward (+1) or back (-1). */
    void stepKey(int delta) {
        if (delta > 0) {
            stopTimer();
            app.goToCycle(app.sim == null ? 1 : app.sim.cycle + 1);
        } else if (app.sim != null && app.sim.cycle > 0) {
            stopTimer();
            app.goToCycle(app.sim.cycle - 1);
        }
    }

    void togglePlay() {
        if (timer.isRunning()) {
            stopTimer();
            app.refreshAll();
            return;
        }
        if (app.sim == null && !app.start()) return;
        if (app.sim.done) return;
        timer.setDelay(1000 / (1 << speed.getSelectedIndex()));
        timer.start();
        play.setText("Pause");
        app.refreshAll();
    }

    boolean playing() {
        return timer.isRunning();
    }

    void stopTimer() {
        timer.stop();
        play.setText(app.sim != null && app.sim.cycle > 0 ? "►  Resume" : "►  Run");
    }

    private void tick() {
        if (app.sim == null || app.sim.done) {
            stopTimer();
            return;
        }
        app.goToCycle(app.sim.cycle + 1);
        if (app.sim.done) {
            stopTimer();
            app.refreshAll();
        }
    }

    // ================================================================= showing the state

    void refresh() {
        Simulator sim = app.sim;
        boolean tomasulo = app.mode.equals("tomasulo");
        modeSeg.options[tomasulo ? 0 : 1].setSelected(true);
        for (var o : modeSeg.options) o.setEnabled(sim == null);
        startReset.setText(sim == null ? "Start" : "Reset");
        back.setEnabled(sim != null && sim.cycle > 0);
        next.setEnabled(sim == null || !sim.done);
        runAll.setEnabled(sim == null || !sim.done);
        play.setEnabled(sim == null || !sim.done);
        if (!timer.isRunning()) play.setText(sim != null && sim.cycle > 0 ? "►  Resume" : "►  Run");

        if (sim == null) {
            furthest = 0;
            refreshReady(tomasulo);
            views.show(viewArea, "ready");
            setSliders(0, 0, false);
            return;
        }
        views.show(viewArea, "running");
        int now = sim.cycle;
        furthest = Math.max(furthest, now);
        setSliders(now, furthest, sim.done);

        refreshKpis(sim, tomasulo);
        if (sim.done && !"completed".equals(sim.haltReason)) {
            halted.setText("<html><b>Simulation halted.</b> " + sim.error + "</html>");
            halted.setVisible(true);
        } else halted.setVisible(false);

        refreshTiming(sim, tomasulo);
        refreshStatusTable(sim, tomasulo);
        viewTabs.options[1].setText(tomasulo ? "Issue / Execute / Write table" : "Instruction status table");
        viewTabs.note.setText(sim.insts.size() + " dynamic instruction" + (sim.insts.size() == 1 ? "" : "s"));
        if (sim instanceof TomasuloEngine t) refreshTomasulo(t);
        else refreshPipeline((PipelineEngine) sim);
        queueCard.setVisible(tomasulo);
        cdbCard.setVisible(tomasulo);
        portsCard.setVisible(tomasulo);
        refreshPredictor(sim.predictor, sim.config.predictorInitial);
        refreshRegisters(sim.regs);
        refreshLog(sim);
        revalidate();
        repaint();
    }

    private void setSliders(int now, int last, boolean done) {
        updating = true;
        slider.setMaximum(Math.max(last, 1));
        slider.setValue(now);
        slider.setEnabled(app.sim != null);
        cycleBox.setValue(now);
        cycleBox.setEnabled(app.sim != null);
        lastLabel.setText("/ " + last + (app.sim != null && !done ? "+" : ""));
        updating = false;
    }

    private void refreshReady(boolean tomasulo) {
        programCard.sub.setText(app.programName);
        Parser.Result parsed = Parser.parse(app.source);
        List<Object[]> rows = new ArrayList<>();
        if (parsed.ok()) {
            for (Program.Instruction i : parsed.program().instructions) {
                String lat = i.latencyKey == null ? "cache" : i.latencyKey.equals("branch") || i.latencyKey.equals("int")
                        ? app.config.latencies.get(i.latencyKey) + " cycle" + (app.config.latencies.get(i.latencyKey) == 1 ? "" : "s")
                        : app.config.latencies.get(i.latencyKey) + " cycles";
                rows.add(new Object[] {String.join(", ", i.labels), i.text, Isa.groupLabel(Isa.groupOf(i.cls)), lat});
            }
        }
        Ui.setRows(programTable, rows);
        var c = app.config;
        String modeText = tomasulo
                ? "Tomasulo mode: in-order issue into reservation stations, out-of-order execution, results broadcast on one CDB."
                : "Regular pipeline: IF → ID → EX → MEM → WB in order, forwarding on, pipelined FP units.";
        readyText.setText("<html><div style='width:300px'>" + modeText + "<br><br>"
                + "<span style='color:" + Ui.hex(Ui.TEXT3) + "'>STATIONS</span><br>Add " + c.stations.get("fpAdd") + " · Mul " + c.stations.get("fpMul")
                + " · Int " + c.stations.get("int") + "<br>Load " + c.stations.get("load") + " · Store " + c.stations.get("store") + " · Queue " + c.queueSize + "<br><br>"
                + "<span style='color:" + Ui.hex(Ui.TEXT3) + "'>CACHE</span><br>" + c.cacheSize + " B, " + c.blockSize + " B blocks · hit " + c.hitLatency + " · miss +" + c.missPenalty + "<br><br>"
                + "<span style='color:" + Ui.hex(Ui.TEXT3) + "'>PREDICTOR</span><br>starts at " + Format.bits(c.predictorInitial) + " (" + Predictor.STATE_NAMES[c.predictorInitial] + ")"
                + (parsed.ok() ? "" : "<br><br><span style='color:" + Ui.hex(Ui.RED) + "'>The program has errors: fix them in the Program editor.</span>")
                + "</div></html>");
    }

    private void refreshKpis(Simulator sim, boolean tomasulo) {
        int now = sim.cycle;
        int completed = 0, flushed = 0, stalled = 0, branches = 0, mis = 0;
        for (DynInst i : sim.insts) {
            if (i.finishedCycle != DynInst.NONE) completed++;
            if (i.flushedCycle != DynInst.NONE) flushed++;
            DynInst.Phase p = phaseAt(i, now);
            if (p != null && List.of("stall-issue", "wait-operands", "wait-branch", "mem-wait", "wait-cdb", "stall").contains(p.kind)) stalled++;
            if (i.cls.equals("branch") && i.actualTaken != null) {
                branches++;
                if (Boolean.TRUE.equals(i.mispredicted)) mis++;
            }
        }
        if (sim instanceof TomasuloEngine t && !t.queue.isEmpty() && !t.queue.get(0).stalls.isEmpty()) stalled++;
        kCycle.set("" + now, "", sim.done ? "of " + now + " total" : "simulation in progress");
        kDone.set("" + completed, "instr", (sim.insts.size() - completed - flushed) + " in flight · " + flushed + " flushed");
        kCpi.set(completed > 0 ? String.format("%.2f", (double) now / completed) : "—", "",
                completed > 0 ? String.format("IPC %.2f", (double) completed / Math.max(now, 1)) : "no instruction completed yet");
        kStalled.set("" + stalled, "", "waiting / stalled this cycle");
        var c = sim.cache;
        kCache.set(c != null && c.accesses > 0 ? Math.round(100.0 * c.hits / c.accesses) + "%" : "—", "",
                c == null ? "empty" : c.hits + " hit · " + c.misses + " miss · " + c.evictions + " evict");
        kBranch.set(branches > 0 ? "" + mis : "—", branches > 0 ? "mispredicted" : "", branches + " resolved");
    }

    /** The phase an instruction was in during `cycle`, or null. */
    private static DynInst.Phase phaseAt(DynInst i, int cycle) {
        for (int k = i.phases.size() - 1; k >= 0; k--) {
            if (i.phases.get(k).cycle == cycle) return i.phases.get(k);
            if (i.phases.get(k).cycle < cycle) return null;
        }
        return null;
    }

    /** The short code shown in a timing-table cell (same as the web version). */
    private static String code(DynInst.Phase p) {
        return switch (p.kind) {
            case "EX" -> p.detail == null ? "EX" : p.detail;
            case "stall", "stall-issue" -> "s";
            case "flushed" -> "X";
            case "issue" -> "IS";
            case "wait-operands", "wait-branch", "mem-wait", "wait-cdb" -> "·";
            case "exec" -> "EX";
            case "mem" -> "M";
            case "write" -> "WR";
            case "commit" -> "C";
            default -> p.kind; // IF, ID, MEM, WB
        };
    }

    private static Color codeColor(String code) {
        return switch (code) {
            case "" -> Ui.TEXT3;
            case "IS", "IF", "ID" -> Ui.PURPLE;
            case "M", "MEM" -> Ui.TEAL;
            case "WR", "WB", "C" -> Ui.GREEN;
            case "s" -> Ui.AMBER;
            case "X" -> Ui.RED;
            case "·" -> Ui.TEXT3;
            default -> Ui.ACCENT; // EX, A1.., M1.., D1..
        };
    }

    /** One row per instruction, one column per cycle (Tutorial 2 style). */
    private void refreshTiming(Simulator sim, boolean tomasulo) {
        int cycles = Math.max(sim.cycle, 1);
        // column k holds cycle k + 1
        String[] cols = new String[cycles];
        for (int c = 1; c <= cycles; c++) cols[c - 1] = Integer.toString(c);
        Object[][] rows = new Object[sim.insts.size()][];
        List<Object[]> names = new ArrayList<>();
        for (int r = 0; r < rows.length; r++) {
            DynInst i = sim.insts.get(r);
            names.add(new Object[] {i.text + (i.flushedCycle != DynInst.NONE ? "  (wrong path)" : "")});
            Object[] row = new Object[cycles];
            for (int c = 1; c <= cycles; c++) {
                DynInst.Phase p = phaseAt(i, c);
                row[c - 1] = p == null ? "" : code(p);
            }
            rows[r] = row;
        }
        Ui.setRows(timingNames, names);
        ((DefaultTableModel) timing.getModel()).setDataVector(rows, cols);
        timing.putClientProperty("currentColumn", sim.cycle - 1);
        for (int c = 0; c < cycles; c++) timing.getColumnModel().getColumn(c).setPreferredWidth(cycles > 99 ? 40 : 34);
        int height = 36 + Math.min(Math.max(rows.length, 3), 14) * timing.getRowHeight() + 12;
        timingScroll.setPreferredSize(new Dimension(100, height));
        statusScroll.setPreferredSize(new Dimension(100, height + 26));
        if (rows.length > 0) timing.scrollRectToVisible(timing.getCellRect(0, cycles - 1, true)); // show the newest cycle
        timingLegend.setText(tomasulo
                ? "IS = issue · · = waiting · EX = execute · M = cache access · WR = write result on the CDB · C = store writes memory · s = cannot issue · X = flushed"
                : "IF / ID / EX (integer & address) / A1.. (FP add-sub) / M1.. (FP multiply) / D1.. (FP divide) / MEM / WB · s = stall · X = flushed");
    }

    private void refreshStatusTable(Simulator sim, boolean tomasulo) {
        int now = sim.cycle;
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
            rows.add(new Object[] {i.id, i.text, tomasulo ? i.tag : one(i.fetchCycle), one(i.issueCycle),
                tomasulo && memOp ? "—" : range(i.execStart, i.execEnd, now),
                !tomasulo && !memOp ? one(i.memStart) : range(i.memStart, i.memEnd, now),
                one(i.writeCycle), statusText(i, tomasulo), String.join(" · ", notes)});
        }
        Ui.setRows(statusTable, rows);
        statusTable.getColumnModel().getColumn(2).setHeaderValue(tomasulo ? "Station" : "IF");
        statusTable.getColumnModel().getColumn(3).setHeaderValue(tomasulo ? "Issue" : "EX start");
        statusTable.getColumnModel().getColumn(6).setHeaderValue(tomasulo ? "Write result" : "WB");
        Ui.widths(statusTable, 36, 170, 70, 70, 80, 80, 95, 130, 300);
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

    /** Colour of a status (web: .st-free, .st-waiting, ...). */
    static Color statusColor(String s) {
        if (s.startsWith("free") || s.startsWith("done")) return Ui.TEXT3;
        if (s.startsWith("waiting") || s.startsWith("in pipeline")) return Ui.AMBER;
        if (s.startsWith("ready")) return Ui.PURPLE;
        if (s.startsWith("executing")) return Ui.ACCENT;
        if (s.startsWith("memory")) return Ui.TEAL;
        if (s.startsWith("completed") || s.startsWith("result")) return Ui.GREEN;
        if (s.startsWith("flushed")) return Ui.RED;
        return Ui.TEXT2;
    }

    private static void setColumns(JTable t, String... names) {
        DefaultTableModel m = (DefaultTableModel) t.getModel();
        if (m.getColumnCount() == names.length && m.getColumnName(0).equals(names[0])) return;
        m.setColumnIdentifiers(names);
    }

    private void refreshTomasulo(TomasuloEngine t) {
        unitsCard.title.setText("Reservation stations & buffers");
        unitsCard.sub.setText("state at the end of cycle " + t.cycle);
        setColumns(unitsTable, "Tag", "Status", "Op", "Vj", "Vk", "Qj", "Qk", "A", "Instruction", "Left", "Why");
        Ui.mono(unitsTable, 0, 2, 3, 4, 5, 6, 7, 8, 9);
        List<Object[]> rows = new ArrayList<>();
        for (List<TomasuloEngine.Station> group : t.stations.values()) {
            for (TomasuloEngine.Station e : group) {
                rows.add(new Object[] {e.tag, e.status, e.op == null ? "—" : e.op, e.vj == null ? "—" : Format.num(e.vj),
                    e.vk == null ? "—" : Format.num(e.vk), e.qj == null ? "" : e.qj, e.qk == null ? "" : e.qk, e.a == null ? "—" : Format.number(e.a),
                    e.instId == null ? "—" : e.text, e.remaining == null ? "—" : e.remaining, e.note == null ? "" : e.note});
            }
        }
        Ui.setRows(unitsTable, rows);
        Ui.widths(unitsTable, 62, 104, 54, 48, 48, 54, 54, 28, 140, 40, 128);

        queueCard.sub.setText(t.queue.size() + "/" + t.config.queueSize);
        List<Object[]> q = new ArrayList<>();
        for (int k = 0; k < t.queue.size(); k++) {
            TomasuloEngine.QueueEntry e = t.queue.get(k);
            q.add(new Object[] {k == 0 ? "next" : "" + k, e.fetchId, e.text, e.predictedTaken == null ? "" : e.predictedTaken ? "pred T" : "pred NT"});
        }
        Ui.setRows(queueTable, q);
        if (!t.queue.isEmpty() && !t.queue.get(0).stalls.isEmpty()) {
            List<String[]> st = t.queue.get(0).stalls;
            queueNote.setText("<html>Head cannot issue: " + st.get(st.size() - 1)[1] + "</html>");
        } else queueNote.setText(t.queue.isEmpty() ? "The queue is empty." : "The head issues when a station is free.");

        String dim = Ui.hex(Ui.TEXT3);
        StringBuilder cdb = new StringBuilder("<html><div style='width:300px'>");
        if (t.cdb == null) cdb.append("Bus idle in cycle ").append(t.cycle).append(".");
        else {
            cdb.append("<span style='color:").append(Ui.hex(Ui.GREEN)).append("'><b>").append(t.cdb.tag()).append("</b></span> broadcasts <b>")
                    .append(Format.num(t.cdb.value())).append("</b> (").append(t.cdb.text()).append(")");
            for (DynInst w : t.cdb.waiting()) cdb.append("<br><span style='color:").append(Ui.hex(Ui.AMBER)).append("'>waiting for the bus: ").append(w.text).append("</span>");
        }
        cdb.append("<br><br><span style='color:").append(dim).append("'>RECENT BROADCASTS</span>");
        List<DynInst> written = new ArrayList<>();
        for (DynInst i : t.insts) if (i.writeCycle != DynInst.NONE && i.result != null && !i.cls.equals("branch") && !i.cls.equals("store")) written.add(i);
        written.sort((a, b) -> b.writeCycle - a.writeCycle);
        if (written.isEmpty()) cdb.append("<br>None yet.");
        for (DynInst i : written.subList(0, Math.min(4, written.size()))) {
            cdb.append("<br><span style='font-family:monospace'><span style='color:").append(dim).append("'>c").append(i.writeCycle).append("</span>&nbsp; <span style='color:")
                    .append(Ui.hex(Ui.GREEN)).append("'>").append(i.tag).append("</span>&nbsp; ").append(i.text).append(" = ").append(Format.num(i.result)).append("</span>");
        }
        cdbText.setText(cdb.append("</div></html>").toString());

        List<DynInst> ports = t.activeAccesses(t.cycle);
        portsCard.sub.setText(ports.size() + "/2 busy · different blocks only");
        StringBuilder sb = new StringBuilder("<html><div style='width:300px'>");
        if (ports.isEmpty()) sb.append("No memory access in this cycle.");
        for (DynInst p : ports) {
            sb.append("<span style='color:").append(Ui.hex(Ui.TEAL)).append("'>●</span> ").append(p.text).append(" · ").append(Format.hex(p.address))
                    .append(" · cycles ").append(p.memStart).append("–").append(p.memEnd).append(Boolean.TRUE.equals(p.cacheHit) ? " · hit" : " · miss").append("<br>");
        }
        portsText.setText(sb.append("</div></html>").toString());
    }

    private void refreshPipeline(PipelineEngine p) {
        unitsCard.title.setText("Pipeline stages");
        unitsCard.sub.setText("forwarding on · pipelined FP units · state in cycle " + p.cycle);
        setColumns(unitsTable, "Stage", "#", "Instruction", "Unit", "Left", "Stalled", "Note");
        Ui.mono(unitsTable, 0, 1, 2);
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
        Ui.widths(unitsTable, 58, 44, 170, 70, 50, 76, 292);
    }

    private void refreshPredictor(Predictor p, int initial) {
        for (int s = 0; s < 4; s++) ((Ui.Badge) predictorStates[s]).set(Format.bits(s), s == p.counter ? (s >= 2 ? Ui.GREEN : Ui.AMBER) : null);
        StringBuilder sb = new StringBuilder("<html><div style='width:300px'>State <b>").append(Format.bits(p.counter)).append("</b> = ")
                .append(Predictor.STATE_NAMES[p.counter]).append(" → predicts <b>").append(p.predict() ? "TAKEN" : "NOT TAKEN").append("</b><br>")
                .append("<span style='color:").append(Ui.hex(Ui.TEXT3)).append("'>starts at ").append(Format.bits(initial)).append(" · ")
                .append(p.predictions).append(" resolved · ").append(p.mispredictions).append(" mispredicted</span>");
        if (p.lastTransition != null) {
            sb.append("<br>Last update in cycle ").append(p.lastTransition[2]).append(": ").append(Format.bits(p.lastTransition[0])).append(" → ")
                    .append(Format.bits(p.lastTransition[1])).append(Boolean.TRUE.equals(p.lastOutcome) ? " (taken)" : " (not taken)");
        }
        predictorText.setText(sb.append("</div></html>").toString());
    }

    private void refreshRegisters(RegisterFile r) {
        boolean fp = regTabs.options[0].isSelected();
        RegisterFile.Entry[] file = fp ? r.F : r.R;
        List<Object[]> rows = new ArrayList<>();
        for (int i = 0; i < 32; i++) rows.add(new Object[] {(fp ? "F" : "R") + i, Format.num(file[i].value), file[i].qi == null ? "" : file[i].qi});
        Ui.setRows(regTable, rows);
        Ui.widths(regTable, 60, 180, 100);
        regTabs.note.setText(app.mode.equals("tomasulo") ? "Qi = pending producer" : "");
        regTabs.note.setForeground(Ui.AMBER);
    }

    private void refreshLog(Simulator sim) {
        List<Object[]> rows = new ArrayList<>();
        int lastNow = -1;
        for (Simulator.Event e : sim.events) {
            if (e.cycle() == sim.cycle) lastNow = rows.size();
            rows.add(new Object[] {"c" + e.cycle(), e.type(), e.message()});
        }
        Ui.setRows(logTable, rows);
        logCard.sub.setText(rows.size() + " events · this cycle highlighted");
        int show = lastNow >= 0 ? lastNow : rows.size() - 1;
        if (show >= 0) logTable.scrollRectToVisible(logTable.getCellRect(show, 0, true));
    }
}
