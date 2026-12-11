package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.CardLayout;
import java.awt.Color;
import java.awt.Component;
import java.awt.Cursor;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.KeyboardFocusManager;
import java.awt.RenderingHints;
import java.awt.event.ActionEvent;
import java.awt.event.KeyEvent;
import java.util.LinkedHashMap;
import java.util.Map;

import javax.swing.AbstractAction;
import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.JButton;
import javax.swing.JComponent;
import javax.swing.JFrame;
import javax.swing.JLabel;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.KeyStroke;
import javax.swing.SwingUtilities;
import javax.swing.text.JTextComponent;

import tomasulo.Examples;
import tomasulo.Parser;
import tomasulo.SimConfig;
import tomasulo.Simulator;

/**
 * The main window, laid out like the web version: a top bar, a menu on the
 * left and one page at a time on the right. It also holds the shared state
 * (program, configuration, mode and the running simulation).
 *
 * Going back one cycle simply runs the program again from the start to the
 * previous cycle: the simulation is deterministic, so this gives exactly the
 * same state without having to save a copy of every cycle.
 */
public class Main extends JFrame {
    String source;
    String programName;
    SimConfig config;
    /** "tomasulo" or "pipeline" */
    String mode = "tomasulo";
    /** The running simulation, or null before Start. */
    Simulator sim;

    final ProgramPanel programPanel;
    final ConfigPanel configPanel;
    final SimulationPanel simulationPanel;
    final MemoryPanel memoryPanel;
    final StatsPanel statsPanel;
    final ProgramsPanel programsPanel;

    private final CardLayout pages = new CardLayout();
    private final JPanel pageArea = new JPanel(pages);
    private final Map<Component, NavItem> nav = new LinkedHashMap<>();
    private final JLabel programLabel = Ui.label("", Ui.BOLD, Ui.TEXT);
    private final Ui.Badge modeBadge = new Ui.Badge("", Ui.ACCENT);
    private final Ui.Badge statusBadge = new Ui.Badge("", null);

    public Main() {
        super("Tomasulo Studio · CSEN 702");
        Examples.Example official = Examples.byId("official");
        source = official.code;
        programName = official.title;
        config = official.config();

        programPanel = new ProgramPanel(this);
        configPanel = new ConfigPanel(this);
        simulationPanel = new SimulationPanel(this);
        memoryPanel = new MemoryPanel(this);
        statsPanel = new StatsPanel(this);
        programsPanel = new ProgramsPanel(this);

        JPanel sidebar = Ui.column();
        sidebar.setOpaque(true);
        sidebar.setBackground(Ui.BG_ELEV);
        sidebar.setBorder(BorderFactory.createCompoundBorder(BorderFactory.createMatteBorder(0, 0, 0, 1, Ui.BORDER), BorderFactory.createEmptyBorder(8, 10, 12, 10)));
        sidebar.setPreferredSize(new Dimension(224, 100));
        section(sidebar, "Simulate");
        addPage(sidebar, "Simulator workspace", simulationPanel);
        addPage(sidebar, "Program editor", programPanel);
        addPage(sidebar, "Configuration", configPanel);
        section(sidebar, "Inspect");
        addPage(sidebar, "Cache & memory", memoryPanel);
        addPage(sidebar, "Performance", statsPanel);
        section(sidebar, "Learn");
        addPage(sidebar, "Test programs", programsPanel);
        sidebar.add(Box.createVerticalGlue());
        JLabel keys = Ui.label("<html>Shortcuts: Space play/pause<br>→ next cycle · ← previous cycle</html>", Ui.SMALL, Ui.TEXT3);
        keys.setBorder(BorderFactory.createCompoundBorder(BorderFactory.createMatteBorder(1, 0, 0, 0, Ui.BORDER), BorderFactory.createEmptyBorder(10, 8, 0, 0)));
        keys.setMaximumSize(new Dimension(224, 60));
        sidebar.add(keys);

        JPanel body = new JPanel(new BorderLayout());
        body.add(sidebar, BorderLayout.WEST);
        body.add(pageArea, BorderLayout.CENTER);
        add(topBar(), BorderLayout.NORTH);
        add(body, BorderLayout.CENTER);
        addShortcuts();

        setDefaultCloseOperation(EXIT_ON_CLOSE);
        setSize(1440, 900);
        setLocationRelativeTo(null);
        show(simulationPanel);
    }

    /** Top bar: logo and name, the loaded program, the mode and the simulation status. */
    private JPanel topBar() {
        JPanel bar = new JPanel(new BorderLayout());
        bar.setBackground(Ui.BG_ELEV);
        bar.setBorder(BorderFactory.createCompoundBorder(BorderFactory.createMatteBorder(0, 0, 1, 0, Ui.BORDER), BorderFactory.createEmptyBorder(9, 16, 9, 16)));
        JPanel left = Ui.row(10);
        left.add(new Logo());
        JPanel name = Ui.column();
        name.add(Ui.label("Tomasulo Studio", Ui.BOLD.deriveFont(14.5f), Ui.TEXT));
        name.add(Ui.label("CSEN 702 · Microprocessors", Ui.SMALL, Ui.TEXT3));
        left.add(name);
        JPanel sep = new JPanel();
        sep.setBackground(Ui.BORDER);
        sep.setPreferredSize(new Dimension(1, 22));
        left.add(Box.createHorizontalStrut(6));
        left.add(sep);
        left.add(Box.createHorizontalStrut(6));
        left.add(programLabel);
        JPanel right = Ui.row(8);
        right.add(modeBadge);
        right.add(statusBadge);
        JPanel rightBox = new JPanel(new java.awt.GridBagLayout()); // centres the badges vertically
        rightBox.setOpaque(false);
        rightBox.add(right);
        JPanel leftBox = new JPanel(new java.awt.GridBagLayout());
        leftBox.setOpaque(false);
        leftBox.add(left);
        bar.add(leftBox, BorderLayout.WEST);
        bar.add(rightBox, BorderLayout.EAST);
        return bar;
    }

    /** The small square logo of the top bar (a chip). */
    private static class Logo extends JComponent {
        Logo() {
            setPreferredSize(new Dimension(30, 30));
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = (Graphics2D) g.create();
            g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g2.setColor(Ui.mix(Ui.ACCENT, Ui.BG_ELEV, 0.18));
            g2.fillRoundRect(0, 0, 29, 29, 9, 9);
            g2.setColor(Ui.BORDER_STRONG);
            g2.drawRoundRect(0, 0, 29, 29, 9, 9);
            g2.setColor(Ui.ACCENT);
            g2.drawRoundRect(9, 9, 11, 11, 3, 3);
            for (int k = 11; k <= 18; k += 3) {
                g2.drawLine(k, 6, k, 8);
                g2.drawLine(k, 21, k, 23);
                g2.drawLine(6, k, 8, k);
                g2.drawLine(21, k, 23, k);
            }
            g2.dispose();
        }
    }

    private void section(JPanel sidebar, String name) {
        JLabel l = Ui.label(name.toUpperCase(), Ui.BOLD.deriveFont(10.5f), Ui.TEXT3);
        l.setBorder(BorderFactory.createEmptyBorder(12, 10, 6, 10));
        sidebar.add(l);
    }

    private void addPage(JPanel sidebar, String name, Component page) {
        NavItem item = new NavItem(name);
        item.addActionListener(e -> show(page));
        nav.put(page, item);
        sidebar.add(item);
        pageArea.add(page, name);
    }

    /** One entry of the left menu; the open page is highlighted with a blue bar. */
    private static class NavItem extends JButton {
        boolean active;

        NavItem(String text) {
            super(text);
            setContentAreaFilled(false);
            setBorderPainted(false);
            setFocusPainted(false);
            setHorizontalAlignment(LEFT);
            setFont(Ui.BOLD.deriveFont(13f));
            setBorder(BorderFactory.createEmptyBorder(8, 12, 8, 10));
            setMaximumSize(new Dimension(224, 34));
            setRolloverEnabled(true);
            setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = (Graphics2D) g.create();
            g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            Color bg = active ? Ui.mix(Ui.ACCENT, Ui.BG_ELEV, 0.12) : getModel().isRollover() ? Ui.SURFACE2 : null;
            if (bg != null) {
                g2.setColor(bg);
                g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 8, 8);
            }
            if (active) {
                g2.setColor(Ui.ACCENT);
                g2.fillRect(0, 4, 2, getHeight() - 8);
            }
            g2.dispose();
            setForeground(active || getModel().isRollover() ? Ui.TEXT : Ui.TEXT2);
            super.paintComponent(g);
        }
    }

    /** Opens a page (and highlights it in the menu). */
    void show(Component page) {
        for (Map.Entry<Component, NavItem> e : nav.entrySet()) {
            e.getValue().active = e.getKey() == page;
            e.getValue().repaint();
            if (e.getKey() == page) pages.show(pageArea, e.getValue().getText());
        }
        refreshAll();
    }

    /** Space = play/pause, → = next cycle, ← = previous cycle (not while typing in a text box). */
    private void addShortcuts() {
        JComponent root = getRootPane();
        bind(root, KeyEvent.VK_RIGHT, "next", () -> simulationPanel.stepKey(+1));
        bind(root, KeyEvent.VK_LEFT, "back", () -> simulationPanel.stepKey(-1));
        bind(root, KeyEvent.VK_SPACE, "play", simulationPanel::togglePlay);
    }

    private static void bind(JComponent root, int key, String name, Runnable action) {
        root.getInputMap(JComponent.WHEN_IN_FOCUSED_WINDOW).put(KeyStroke.getKeyStroke(key, 0), name);
        root.getActionMap().put(name, new AbstractAction() {
            @Override
            public void actionPerformed(ActionEvent e) {
                if (KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner() instanceof JTextComponent) return;
                action.run();
            }
        });
    }

    /** Discards the simulation (after the program, the configuration or the mode changed). */
    void resetSimulation() {
        simulationPanel.stopTimer();
        sim = null;
        refreshAll();
    }

    /** Parses and checks everything, then creates the simulation at cycle 0. Returns false on errors. */
    boolean start() {
        Parser.Result parsed = Parser.parse(source);
        if (!parsed.ok()) {
            JOptionPane.showMessageDialog(this, "The program has errors:\n" + parsed.errorText(), "Program errors", JOptionPane.ERROR_MESSAGE);
            show(programPanel);
            return false;
        }
        var issues = config.validate();
        if (!issues.isEmpty()) {
            JOptionPane.showMessageDialog(this, "Invalid configuration: " + issues.get(0).message(), "Configuration", JOptionPane.ERROR_MESSAGE);
            show(configPanel);
            return false;
        }
        sim = Simulator.create(mode, parsed.program(), config.copy());
        return true;
    }

    /** Shows the state at the end of cycle `target` (runs the program again from cycle 0 if going back). */
    void goToCycle(int target) {
        if (sim == null && !start()) return;
        if (target < sim.cycle) {
            sim = Simulator.create(mode, sim.program, sim.config);
        }
        while (sim.cycle < target && !sim.done) sim.step();
        refreshAll();
    }

    void refreshAll() {
        programLabel.setText(programName);
        boolean tomasulo = mode.equals("tomasulo");
        modeBadge.set(tomasulo ? "Tomasulo · out-of-order" : "Regular pipeline · in-order", tomasulo ? Ui.ACCENT : Ui.PURPLE);
        if (sim == null) statusBadge.set("●  Not started", null);
        else if (simulationPanel.playing()) statusBadge.set("●  Running · cycle " + sim.cycle, Ui.ACCENT);
        else if (!sim.done) statusBadge.set("●  Paused · cycle " + sim.cycle, Ui.AMBER);
        else if ("completed".equals(sim.haltReason)) statusBadge.set("●  Completed · cycle " + sim.cycle, Ui.GREEN);
        else statusBadge.set("●  Halted · cycle " + sim.cycle, Ui.RED);
        simulationPanel.refresh();
        memoryPanel.refresh();
        statsPanel.refresh();
        configPanel.refreshLock();
        programPanel.refreshLock();
    }

    public static void main(String[] args) {
        SwingUtilities.invokeLater(() -> {
            Ui.install();
            new Main().setVisible(true);
        });
    }
}
