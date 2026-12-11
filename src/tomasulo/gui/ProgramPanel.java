package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.Dimension;
import java.awt.FontMetrics;
import java.awt.Graphics;
import java.awt.GridBagConstraints;
import java.awt.GridBagLayout;
import java.awt.Insets;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.JComboBox;
import javax.swing.JComponent;
import javax.swing.JFileChooser;
import javax.swing.JLabel;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTable;
import javax.swing.JTextArea;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;

import tomasulo.Examples;
import tomasulo.Parser;
import tomasulo.Program;

/** Program editor page: the assembly text with line numbers, open/save, examples and the parser messages. */
class ProgramPanel extends JPanel {
    private final Main app;
    private final JTextArea editor = new JTextArea();
    private final Gutter gutter = new Gutter();
    private final JTable messages = Ui.table("Line", "Type", "Message");
    private final Ui.Card editorCard = new Ui.Card("Assembly", "");
    private final Ui.Badge state = new Ui.Badge("", null);
    private final JLabel lockNote = Ui.label(" ", Ui.SMALL, Ui.AMBER);
    /** Lines with an error (shown in red in the line numbers). */
    private final Set<Integer> errorLines = new HashSet<>();
    private boolean loading;

    ProgramPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        setOpaque(false);
        editor.setFont(Ui.MONO.deriveFont(13.5f));
        editor.setTabSize(4);
        editor.setBackground(Ui.BG_ELEV);
        editor.setForeground(Ui.TEXT);
        editor.setCaretColor(Ui.ACCENT);
        editor.setSelectionColor(Ui.mix(Ui.ACCENT, Ui.BG_ELEV, 0.35));
        editor.setSelectedTextColor(Ui.TEXT);
        editor.setBorder(BorderFactory.createEmptyBorder(10, 14, 10, 14));
        editor.setText(app.source);
        editor.getDocument().addDocumentListener(new DocumentListener() {
            public void insertUpdate(DocumentEvent e) { changed(); }
            public void removeUpdate(DocumentEvent e) { changed(); }
            public void changedUpdate(DocumentEvent e) { changed(); }
        });

        Ui.Btn open = new Ui.Btn("Open file…", false);
        open.addActionListener(e -> openFile());
        Ui.Btn save = new Ui.Btn("Save as…", false);
        save.addActionListener(e -> saveFile());
        JComboBox<String> load = new JComboBox<>();
        load.addItem("Load an example…");
        for (Examples.Example ex : Examples.ALL) load.addItem(ex.title);
        load.setMaximumRowCount(20);
        load.addActionListener(e -> {
            int i = load.getSelectedIndex();
            if (i > 0) loadExample(Examples.ALL.get(i - 1));
            load.setSelectedIndex(0);
        });
        editorCard.actions.add(state);
        editorCard.actions.add(load);
        editorCard.actions.add(open);
        editorCard.actions.add(save);
        JScrollPane sp = Ui.scroll(editor);
        sp.getViewport().setBackground(Ui.BG_ELEV);
        sp.setRowHeaderView(gutter);
        sp.setPreferredSize(new Dimension(100, 560));
        JPanel editorBox = new JPanel(new BorderLayout());
        editorBox.setOpaque(false);
        editorBox.add(sp, BorderLayout.CENTER);
        lockNote.setBorder(BorderFactory.createEmptyBorder(6, 14, 0, 14));
        editorBox.add(lockNote, BorderLayout.SOUTH);
        editorCard.body(editorBox, false);

        Ui.widths(messages, 50, 70, 240);
        messages.setAutoResizeMode(JTable.AUTO_RESIZE_LAST_COLUMN);
        Ui.cellStyle(messages, (cell, t, row, col, text) -> {
            if (col == 1) cell.setForeground(text.equals("error") ? Ui.RED : Ui.AMBER);
            if (col == 0) cell.setForeground(Ui.TEXT3);
        });
        Ui.Card msgCard = Ui.card("Messages", "errors must be fixed before simulating", Ui.scrollTable(messages, 200), false);
        JLabel syntax = Ui.label("<html><div style='width:270px'>"
                + "One instruction per line, e.g. <code>L.D F0, 0(R1)</code> or <code>ADDI R1, R1, #8</code>.<br><br>"
                + "<b>Labels:</b> <code>LOOP:</code> on its own line or before an instruction.<br>"
                + "<b>Immediates:</b> <code>#8</code> &nbsp; <b>Memory:</b> <code>offset(Rbase)</code><br>"
                + "<b>Comments:</b> <code>;</code> or <code>//</code> to the end of the line.<br><br>"
                + "FP: ADD.D SUB.D MUL.D DIV.D · Integer: ADDI SUBI (DADDI)<br>"
                + "Memory: L.D S.D LD SD LW SW · Branches: BNE BEQ BNEZ BEQZ"
                + "</div></html>", Ui.UI, Ui.TEXT2);
        Ui.Card syntaxCard = Ui.card("Syntax (course format)", null, syntax, true);

        JPanel right = Ui.column();
        right.add(msgCard);
        right.add(Box.createVerticalStrut(14));
        right.add(syntaxCard);

        JPanel grid = new JPanel(new GridBagLayout());
        grid.setOpaque(false);
        GridBagConstraints g = new GridBagConstraints();
        g.anchor = GridBagConstraints.NORTH;
        g.fill = GridBagConstraints.HORIZONTAL;
        g.weightx = 1;
        g.weighty = 1;
        g.insets = new Insets(0, 0, 0, 14);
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
        free.add(editorCard, BorderLayout.NORTH);
        grid.add(free, g);
        g.weightx = 0;
        g.insets = new Insets(0, 0, 0, 0);
        JPanel fixed = new JPanel(new BorderLayout()) {
            @Override
            public Dimension getPreferredSize() {
                return new Dimension(380, super.getPreferredSize().height);
            }
        };
        fixed.setOpaque(false);
        fixed.add(right, BorderLayout.NORTH);
        grid.add(fixed, g);
        add(Ui.page("Program editor", "Write the program in the course assembly format. It is checked while you type.", grid), BorderLayout.CENTER);
        check();
    }

    /** Line numbers on the left of the editor (error lines in red). */
    private class Gutter extends JComponent {
        @Override
        public Dimension getPreferredSize() {
            return new Dimension(46, editor.getPreferredSize().height);
        }

        @Override
        protected void paintComponent(Graphics g) {
            g.setColor(Ui.SURFACE);
            g.fillRect(0, 0, getWidth(), getHeight());
            g.setColor(Ui.BORDER);
            g.drawLine(getWidth() - 1, 0, getWidth() - 1, getHeight());
            FontMetrics fm = editor.getFontMetrics(editor.getFont());
            g.setFont(Ui.MONO.deriveFont(11.5f));
            FontMetrics small = g.getFontMetrics();
            int top = editor.getInsets().top;
            for (int line = 1; line <= editor.getLineCount(); line++) {
                String n = Integer.toString(line);
                boolean bad = errorLines.contains(line);
                g.setColor(bad ? Ui.RED : Ui.TEXT3);
                int y = top + (line - 1) * fm.getHeight() + fm.getAscent();
                g.drawString(n, getWidth() - 10 - small.stringWidth(n), y);
                if (bad) g.fillOval(6, y - 7, 6, 6);
            }
        }
    }

    private void changed() {
        if (loading) return;
        app.source = editor.getText();
        app.programName = "Custom program";
        check();
        if (app.sim != null) app.resetSimulation();
        else app.refreshAll();
    }

    /** Parses the program and lists the messages. */
    private void check() {
        Parser.Result r = Parser.parse(app.source);
        List<Object[]> rows = new ArrayList<>();
        errorLines.clear();
        for (Program.Diagnostic d : r.diagnostics()) {
            rows.add(new Object[] {d.line(), d.severity(), d.message()});
            if (d.severity().equals("error")) errorLines.add(d.line());
        }
        Ui.setRows(messages, rows);
        if (r.ok()) state.set("●  " + r.program().size() + " instructions", Ui.GREEN);
        else state.set("●  " + errorLines.size() + " error line" + (errorLines.size() == 1 ? "" : "s"), Ui.RED);
        editorCard.sub.setText(app.programName);
        gutter.revalidate();
        gutter.repaint();
    }

    /** Loads a built-in example with its registers, memory and settings, then opens the workspace. */
    void loadExample(Examples.Example ex) {
        loading = true;
        editor.setText(ex.code);
        editor.setCaretPosition(0);
        loading = false;
        app.source = ex.code;
        app.programName = ex.title;
        app.config = ex.config();
        app.configPanel.loadFromConfig();
        check();
        app.resetSimulation();
        app.show(app.simulationPanel);
    }

    private void openFile() {
        JFileChooser fc = new JFileChooser();
        if (fc.showOpenDialog(this) != JFileChooser.APPROVE_OPTION) return;
        try {
            editor.setText(Files.readString(fc.getSelectedFile().toPath(), StandardCharsets.UTF_8));
            app.programName = fc.getSelectedFile().getName().replaceAll("\\.[^.]+$", "");
            check();
            app.refreshAll();
        } catch (IOException ex) {
            JOptionPane.showMessageDialog(this, "Cannot read the file: " + ex.getMessage());
        }
    }

    private void saveFile() {
        JFileChooser fc = new JFileChooser();
        if (fc.showSaveDialog(this) != JFileChooser.APPROVE_OPTION) return;
        try {
            Files.writeString(fc.getSelectedFile().toPath(), editor.getText(), StandardCharsets.UTF_8);
        } catch (IOException ex) {
            JOptionPane.showMessageDialog(this, "Cannot write the file: " + ex.getMessage());
        }
    }

    /** The program cannot be edited while a simulation is loaded (press Reset first). */
    void refreshLock() {
        editor.setEditable(app.sim == null);
        lockNote.setText(app.sim == null ? " " : "A simulation is loaded: press Reset in the workspace to edit the program.");
        editorCard.sub.setText(app.programName);
    }
}
