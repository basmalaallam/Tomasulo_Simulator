package tomasulo.gui;

import java.awt.AlphaComposite;
import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Component;
import java.awt.Cursor;
import java.awt.Dimension;
import java.awt.FlowLayout;
import java.awt.Font;
import java.awt.Graphics;
import java.awt.Graphics2D;
import java.awt.GraphicsEnvironment;
import java.awt.Rectangle;
import java.awt.RenderingHints;
import java.util.Arrays;
import java.util.List;

import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.ButtonGroup;
import javax.swing.JButton;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTable;
import javax.swing.JTextArea;
import javax.swing.JToggleButton;
import javax.swing.Scrollable;
import javax.swing.UIManager;
import javax.swing.border.Border;
import javax.swing.plaf.ColorUIResource;
import javax.swing.plaf.FontUIResource;
import javax.swing.plaf.basic.BasicScrollBarUI;
import javax.swing.plaf.metal.DefaultMetalTheme;
import javax.swing.plaf.metal.MetalLookAndFeel;
import javax.swing.table.DefaultTableCellRenderer;
import javax.swing.table.DefaultTableModel;

/**
 * The look of the window: the same dark colours as the web version
 * (src/styles/global.css) and small reusable pieces built from plain Swing:
 * pages, cards, buttons, badges, KPI tiles and styled tables.
 */
final class Ui {
    private Ui() {}

    // ---------------------------------------------------------------- colours (web: --bg, --surface, ...)
    static final Color BG = new Color(0x090d15);
    static final Color BG_ELEV = new Color(0x0c111b);
    static final Color SURFACE = new Color(0x111827);
    static final Color SURFACE2 = new Color(0x151e30);
    static final Color SURFACE3 = new Color(0x1b2538);
    static final Color BORDER = new Color(0x1e293b);
    static final Color BORDER_STRONG = new Color(0x2b3a52);
    static final Color TEXT = new Color(0xe7edf6);
    static final Color TEXT2 = new Color(0x9eabc0);
    static final Color TEXT3 = new Color(0x66758d);
    static final Color ACCENT = new Color(0x38bdf8);
    static final Color ACCENT_STRONG = new Color(0x0ea5e9);
    static final Color GREEN = new Color(0x34d399);
    static final Color AMBER = new Color(0xfbbf24);
    static final Color ORANGE = new Color(0xfb923c);
    static final Color RED = new Color(0xf87171);
    static final Color PURPLE = new Color(0xa78bfa);
    static final Color INDIGO = new Color(0x818cf8);
    static final Color TEAL = new Color(0x2dd4bf);

    /** A pale version of a colour on the card background (web: --amber-soft and so on). */
    static Color soft(Color c) {
        return mix(c, SURFACE, 0.14);
    }

    static Color mix(Color a, Color b, double amountOfA) {
        return new Color((int) (a.getRed() * amountOfA + b.getRed() * (1 - amountOfA)),
                (int) (a.getGreen() * amountOfA + b.getGreen() * (1 - amountOfA)),
                (int) (a.getBlue() * amountOfA + b.getBlue() * (1 - amountOfA)));
    }

    static String hex(Color c) {
        return String.format("#%06x", c.getRGB() & 0xffffff);
    }

    // ---------------------------------------------------------------- fonts
    static final Font UI = font(13f, "Segoe UI", "Inter", "Helvetica Neue", Font.SANS_SERIF);
    static final Font BOLD = available("Segoe UI Semibold") ? font(13f, "Segoe UI Semibold") : UI.deriveFont(Font.BOLD);
    static final Font SMALL = UI.deriveFont(11.5f);
    static final Font MONO = font(12.5f, "Cascadia Mono", "JetBrains Mono", "Consolas", "Menlo", Font.MONOSPACED);

    private static boolean available(String name) {
        return Arrays.asList(GraphicsEnvironment.getLocalGraphicsEnvironment().getAvailableFontFamilyNames()).contains(name);
    }

    /** The first installed font of the list (the last entry is always a Java default font). */
    private static Font font(float size, String... names) {
        for (String n : names) {
            if (n.equals(Font.SANS_SERIF) || n.equals(Font.MONOSPACED) || available(n)) return new Font(n, Font.PLAIN, 1).deriveFont(size);
        }
        return new Font(Font.SANS_SERIF, Font.PLAIN, 1).deriveFont(size);
    }

    // ---------------------------------------------------------------- the whole window

    /** Dark colours for every standard Swing part (text fields, combo boxes, dialogs, ...). */
    static void install() {
        MetalLookAndFeel.setCurrentTheme(new DefaultMetalTheme() {
            public String getName() { return "Tomasulo dark"; }
            protected ColorUIResource getPrimary1() { return new ColorUIResource(ACCENT); }
            protected ColorUIResource getPrimary2() { return new ColorUIResource(ACCENT); }
            protected ColorUIResource getPrimary3() { return new ColorUIResource(mix(ACCENT, SURFACE, 0.25)); }
            protected ColorUIResource getSecondary1() { return new ColorUIResource(BORDER_STRONG); }
            protected ColorUIResource getSecondary2() { return new ColorUIResource(BORDER); }
            protected ColorUIResource getSecondary3() { return new ColorUIResource(BG); }
            protected ColorUIResource getBlack() { return new ColorUIResource(TEXT); }
            protected ColorUIResource getWhite() { return new ColorUIResource(BG_ELEV); }
            public ColorUIResource getInactiveControlTextColor() { return new ColorUIResource(TEXT3); }
            public ColorUIResource getInactiveSystemTextColor() { return new ColorUIResource(TEXT3); }
            public FontUIResource getControlTextFont() { return new FontUIResource(UI); }
            public FontUIResource getSystemTextFont() { return new FontUIResource(UI); }
            public FontUIResource getUserTextFont() { return new FontUIResource(UI); }
            public FontUIResource getMenuTextFont() { return new FontUIResource(UI); }
            public FontUIResource getSubTextFont() { return new FontUIResource(SMALL); }
            public FontUIResource getWindowTitleFont() { return new FontUIResource(BOLD); }
        });
        try {
            UIManager.setLookAndFeel(new MetalLookAndFeel());
        } catch (Exception ignored) {
            // keep the default look
        }
        Border field = BorderFactory.createCompoundBorder(BorderFactory.createLineBorder(BORDER_STRONG), BorderFactory.createEmptyBorder(5, 8, 5, 8));
        UIManager.put("TextField.border", field);
        UIManager.put("FormattedTextField.border", field);
        UIManager.put("TextField.inactiveBackground", BG_ELEV);
        UIManager.put("TextField.caretForeground", ACCENT);
        UIManager.put("TextArea.caretForeground", ACCENT);
        UIManager.put("ComboBox.background", BG_ELEV);
        UIManager.put("ComboBox.selectionBackground", SURFACE3);
        UIManager.put("ComboBox.selectionForeground", TEXT);
        UIManager.put("ComboBox.disabledBackground", BG_ELEV);
        UIManager.put("Button.gradient", null);
        UIManager.put("ToggleButton.gradient", null);
        UIManager.put("Slider.gradient", null);
        UIManager.put("Slider.focusGradient", null);
        UIManager.put("Button.disabledText", TEXT3);
        UIManager.put("ToggleButton.disabledText", TEXT2);
        UIManager.put("Label.disabledForeground", TEXT3);
        UIManager.put("Panel.background", BG);
        UIManager.put("OptionPane.background", SURFACE);
        UIManager.put("Table.focusCellHighlightBorder", BorderFactory.createEmptyBorder(0, 10, 0, 10));
        UIManager.put("ToolTip.background", SURFACE3);
        UIManager.put("ToolTip.foreground", TEXT);
        UIManager.put("ToolTip.border", BorderFactory.createCompoundBorder(BorderFactory.createLineBorder(BORDER_STRONG), BorderFactory.createEmptyBorder(6, 8, 6, 8)));
        UIManager.put("ScrollPane.border", BorderFactory.createEmptyBorder());
    }

    private static Graphics2D smooth(Graphics g) {
        Graphics2D g2 = (Graphics2D) g.create();
        g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        return g2;
    }

    // ---------------------------------------------------------------- page, card

    /** A page: big title, grey description, then the content. It scrolls down when it is taller than the window. */
    static JScrollPane page(String title, String description, JComponent content) {
        Page p = new Page();
        p.setLayout(new BorderLayout(0, 16));
        p.setBackground(BG);
        p.setBorder(BorderFactory.createEmptyBorder(18, 20, 30, 20));
        JPanel head = column();
        head.add(label(title, BOLD.deriveFont(19f), TEXT));
        head.add(Box.createVerticalStrut(3));
        head.add(label(description, UI, TEXT2));
        p.add(head, BorderLayout.NORTH);
        p.add(content, BorderLayout.CENTER);
        JScrollPane sp = scroll(p);
        sp.getViewport().setBackground(BG);
        return sp;
    }

    /** A panel that follows the width of the window (so the page only scrolls up and down). */
    static class Page extends JPanel implements Scrollable {
        public Dimension getPreferredScrollableViewportSize() { return getPreferredSize(); }
        public int getScrollableUnitIncrement(Rectangle r, int o, int d) { return 20; }
        public int getScrollableBlockIncrement(Rectangle r, int o, int d) { return r.height - 40; }
        public boolean getScrollableTracksViewportWidth() { return true; }
        public boolean getScrollableTracksViewportHeight() {
            return getParent() != null && getParent().getHeight() > getPreferredSize().height;
        }
    }

    /** A rounded box with a title line, like the web "panel". */
    static class Card extends JPanel {
        final JLabel title = label("", BOLD, TEXT);
        final JLabel sub = label("", SMALL, TEXT3);
        /** Buttons or badges shown on the right of the title line. */
        final JPanel actions = row(6);
        final JPanel head = new JPanel(new BorderLayout(10, 0));

        Card(String titleText, String subText) {
            super(new BorderLayout());
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(1, 1, 6, 1));
            title.setText(titleText);
            sub.setText(subText == null ? "" : subText);
            JPanel left = row(8);
            left.add(title);
            left.add(sub);
            head.setOpaque(false);
            head.setBorder(BorderFactory.createCompoundBorder(BorderFactory.createMatteBorder(0, 0, 1, 0, BORDER), BorderFactory.createEmptyBorder(10, 14, 10, 14)));
            head.add(left, BorderLayout.CENTER);
            head.add(actions, BorderLayout.EAST);
            if (titleText != null) add(head, BorderLayout.NORTH);
        }

        /** Puts the content in the card; `padded` adds space around it (not for tables). */
        Card body(JComponent c, boolean padded) {
            if (padded) {
                JPanel p = new JPanel(new BorderLayout());
                p.setOpaque(false);
                p.setBorder(BorderFactory.createEmptyBorder(10, 14, 6, 14));
                p.add(c, BorderLayout.NORTH); // content at the top of the card
                c = p;
            }
            add(c, BorderLayout.CENTER);
            return this;
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = smooth(g);
            g2.setColor(SURFACE);
            g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 14, 14);
            g2.setColor(BORDER);
            g2.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 14, 14);
            g2.dispose();
        }
    }

    static Card card(String title, String sub, JComponent content, boolean padded) {
        return new Card(title, sub).body(content, padded);
    }

    // ---------------------------------------------------------------- small pieces

    static JLabel label(String text, Font f, Color c) {
        JLabel l = new JLabel(text);
        l.setFont(f);
        l.setForeground(c);
        return l;
    }

    /** A transparent left-to-right row. */
    static JPanel row(int gap) {
        JPanel p = new JPanel(new FlowLayout(FlowLayout.LEFT, gap, 0));
        p.setOpaque(false);
        return p;
    }

    /** A transparent top-to-bottom column (children aligned left). */
    static JPanel column() {
        JPanel p = new JPanel() {
            @Override
            public Component add(Component c) {
                if (c instanceof JComponent j) j.setAlignmentX(LEFT_ALIGNMENT);
                return super.add(c);
            }
        };
        p.setLayout(new BoxLayout(p, BoxLayout.Y_AXIS));
        p.setOpaque(false);
        return p;
    }

    /** Read-only multi-line text in the card colours. */
    static JTextArea text(Font f) {
        JTextArea t = new JTextArea();
        t.setEditable(false);
        t.setFont(f);
        t.setBackground(SURFACE);
        t.setForeground(TEXT2);
        t.setLineWrap(true);
        t.setWrapStyleWord(true);
        t.setBorder(BorderFactory.createEmptyBorder(8, 14, 8, 14));
        return t;
    }

    /** A flat rounded button; `primary` is the blue one. */
    static class Btn extends JButton {
        private final boolean primary;

        Btn(String text, boolean primary) {
            super(text);
            this.primary = primary;
            setContentAreaFilled(false);
            setBorderPainted(false);
            setFocusPainted(false);
            setOpaque(false);
            setRolloverEnabled(true);
            setFont(BOLD.deriveFont(12.5f));
            setForeground(primary ? new Color(0x04121d) : TEXT);
            setBorder(BorderFactory.createEmptyBorder(7, 13, 7, 13));
            setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = smooth(g);
            boolean over = getModel().isRollover() && isEnabled();
            if (!isEnabled()) g2.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, 0.45f));
            g2.setColor(primary ? (over ? ACCENT_STRONG : ACCENT) : (over ? SURFACE3 : SURFACE2));
            g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 8, 8);
            if (!primary) {
                g2.setColor(over ? TEXT3 : BORDER_STRONG);
                g2.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 8, 8);
            }
            g2.dispose();
            super.paintComponent(g);
        }
    }

    /** A toggle button drawn by its owner (used by Seg and Tabs). */
    private static JToggleButton flatToggle(String name, boolean underline) {
        JToggleButton b = new JToggleButton(name) {
            @Override
            protected void paintComponent(Graphics g) {
                if (isSelected() && !underline) {
                    Graphics2D g2 = smooth(g);
                    g2.setColor(SURFACE);
                    g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 7, 7);
                    g2.setColor(BORDER_STRONG);
                    g2.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 7, 7);
                    g2.dispose();
                }
                setForeground(isSelected() ? TEXT : TEXT2);
                if (isEnabled()) super.paintComponent(g);
                else {
                    // Swing would draw a disabled, selected label in the background colour (invisible)
                    Graphics2D g2 = smooth(g);
                    g2.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
                    g2.setFont(getFont());
                    g2.setColor(isSelected() ? TEXT2 : TEXT3);
                    java.awt.FontMetrics fm = g2.getFontMetrics();
                    g2.drawString(getText(), (getWidth() - fm.stringWidth(getText())) / 2, (getHeight() + fm.getAscent() - fm.getDescent()) / 2);
                    g2.dispose();
                }
                if (isSelected() && underline) {
                    g.setColor(ACCENT);
                    g.fillRect(0, getHeight() - 2, getWidth(), 2);
                }
            }
        };
        b.setContentAreaFilled(false);
        b.setBorderPainted(false);
        b.setFocusPainted(false);
        b.setFont(BOLD.deriveFont(12.5f));
        b.setBorder(underline ? BorderFactory.createEmptyBorder(11, 10, 10, 10) : BorderFactory.createEmptyBorder(4, 11, 4, 11));
        b.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        return b;
    }

    /** A segmented switch (web: .seg), e.g. Tomasulo | Regular pipeline. */
    static class Seg extends JPanel {
        final JToggleButton[] options;

        Seg(String... names) {
            super(new FlowLayout(FlowLayout.LEFT, 2, 0));
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(3, 3, 3, 3));
            ButtonGroup group = new ButtonGroup();
            options = new JToggleButton[names.length];
            for (int i = 0; i < names.length; i++) {
                options[i] = flatToggle(names[i], false);
                group.add(options[i]);
                add(options[i]);
            }
            options[0].setSelected(true);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = smooth(g);
            g2.setColor(SURFACE2);
            g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 9, 9);
            g2.setColor(BORDER);
            g2.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 9, 9);
            g2.dispose();
        }
    }

    /** Text tabs with a blue line under the chosen one (web: .tabs). */
    static class Tabs extends JPanel {
        final JToggleButton[] options;
        final JLabel note = label("", SMALL, TEXT3);

        Tabs(String... names) {
            super(new BorderLayout());
            setOpaque(false);
            setBorder(BorderFactory.createCompoundBorder(BorderFactory.createMatteBorder(0, 0, 1, 0, BORDER), BorderFactory.createEmptyBorder(0, 8, 0, 14)));
            JPanel left = row(2);
            ButtonGroup group = new ButtonGroup();
            options = new JToggleButton[names.length];
            for (int i = 0; i < names.length; i++) {
                options[i] = flatToggle(names[i], true);
                group.add(options[i]);
                left.add(options[i]);
            }
            options[0].setSelected(true);
            add(left, BorderLayout.WEST);
            add(note, BorderLayout.EAST);
        }
    }

    /** A small rounded label with a pale background (web: .badge). */
    static class Badge extends JLabel {
        private Color tone;

        Badge(String text, Color tone) {
            setFont(BOLD.deriveFont(11.5f));
            setBorder(BorderFactory.createEmptyBorder(3, 9, 3, 9));
            set(text, tone);
        }

        /** tone null = grey */
        void set(String text, Color tone) {
            this.tone = tone;
            setText(text);
            setForeground(tone == null ? TEXT2 : tone);
            repaint();
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = smooth(g);
            g2.setColor(tone == null ? SURFACE3 : mix(tone, SURFACE, 0.16));
            g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, getHeight(), getHeight());
            g2.dispose();
            super.paintComponent(g);
        }
    }

    /** One number tile of the KPI strip: small grey title, big value, grey line below. */
    static class Kpi extends JPanel {
        private final JLabel value = label("—", BOLD.deriveFont(21f), TEXT);
        private final JLabel unit = label("", SMALL, TEXT3);
        private final JLabel foot = label(" ", SMALL, TEXT3);

        Kpi(String title) {
            setLayout(new BoxLayout(this, BoxLayout.Y_AXIS));
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(10, 12, 10, 12));
            JPanel v = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0));
            v.setOpaque(false);
            v.add(value);
            v.add(Box.createHorizontalStrut(5));
            v.add(unit);
            JLabel t = label(title.toUpperCase(), BOLD.deriveFont(11f), TEXT3);
            for (JComponent c : new JComponent[] {t, v, foot}) {
                c.setAlignmentX(LEFT_ALIGNMENT);
                add(c);
            }
        }

        void set(String v, String u, String f) {
            value.setText(v);
            unit.setText(u);
            foot.setText(f);
        }

        @Override
        protected void paintComponent(Graphics g) {
            Graphics2D g2 = smooth(g);
            g2.setColor(SURFACE);
            g2.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 12, 12);
            g2.setColor(BORDER);
            g2.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 12, 12);
            g2.dispose();
        }
    }

    // ---------------------------------------------------------------- tables

    /** Lets a table colour single cells (status dots, Qi tags in amber, ...). */
    interface CellStyle {
        void apply(JLabel cell, JTable table, int row, int column, String text);
    }

    /** A read-only table with the given column names, in the web table style. */
    static JTable table(String... columns) {
        DefaultTableModel model = new DefaultTableModel(columns, 0) {
            @Override
            public boolean isCellEditable(int row, int column) {
                return false;
            }
        };
        JTable t = new JTable(model);
        style(t);
        return t;
    }

    /** Dark rows, thin lines between rows, small grey upper-case column titles. */
    static void style(JTable t) {
        t.setFont(UI.deriveFont(12.5f));
        t.setRowHeight(30);
        t.setShowVerticalLines(false);
        t.setShowHorizontalLines(true);
        t.setGridColor(BORDER);
        t.setIntercellSpacing(new Dimension(0, 1));
        t.setBackground(SURFACE);
        t.setForeground(TEXT);
        t.setSelectionBackground(mix(ACCENT, SURFACE, 0.16));
        t.setSelectionForeground(TEXT);
        t.setFillsViewportHeight(true);
        t.setDefaultRenderer(Object.class, new Cell());
        t.getTableHeader().setReorderingAllowed(false);
        t.getTableHeader().setBackground(SURFACE);
        t.getTableHeader().setDefaultRenderer(new DefaultTableCellRenderer() {
            @Override
            public Component getTableCellRendererComponent(JTable table, Object value, boolean sel, boolean focus, int row, int col) {
                super.getTableCellRendererComponent(table, value, sel, focus, row, col);
                setText(value == null ? "" : value.toString().toUpperCase());
                setFont(BOLD.deriveFont(11f));
                setForeground(col == (table.getClientProperty("currentColumn") instanceof Integer i ? i : -1) ? ACCENT : TEXT3);
                setBackground(SURFACE);
                setHorizontalAlignment(table.getClientProperty("centerFrom") instanceof Integer i && col >= i ? CENTER : LEFT);
                setBorder(BorderFactory.createCompoundBorder(BorderFactory.createMatteBorder(0, 0, 1, 0, BORDER), BorderFactory.createEmptyBorder(8, 10, 8, 10)));
                return this;
            }
        });
    }

    /** Columns shown in the code font. */
    static void mono(JTable t, int... columns) {
        for (int c : columns) t.putClientProperty("mono" + c, true);
    }

    static void cellStyle(JTable t, CellStyle s) {
        t.putClientProperty("style", s);
    }

    /** Draws one table cell: the text with padding, then the table's own CellStyle if it has one. */
    static class Cell extends DefaultTableCellRenderer {
        @Override
        public Component getTableCellRendererComponent(JTable t, Object value, boolean sel, boolean focus, int row, int col) {
            super.getTableCellRendererComponent(t, value, sel, false, row, col);
            String text = value == null ? "" : value.toString();
            setText(text);
            int pad = t.getClientProperty("padding") instanceof Integer i ? i : 10;
            setBorder(BorderFactory.createEmptyBorder(0, pad, 0, pad));
            setFont(Boolean.TRUE.equals(t.getClientProperty("mono" + col)) ? MONO : t.getFont());
            setForeground(TEXT);
            setBackground(SURFACE);
            setHorizontalAlignment(LEFT);
            setToolTipText(text.length() > 12 ? text : null); // full text when a narrow column cuts it
            if (t.getClientProperty("style") instanceof CellStyle s) s.apply(this, t, row, col, text);
            if (sel) setBackground(t.getSelectionBackground());
            return this;
        }
    }

    /** Replaces all rows of a table. */
    static void setRows(JTable t, List<Object[]> rows) {
        DefaultTableModel m = (DefaultTableModel) t.getModel();
        m.setRowCount(0);
        for (Object[] r : rows) m.addRow(r);
    }

    static void widths(JTable t, int... w) {
        for (int i = 0; i < w.length && i < t.getColumnCount(); i++) t.getColumnModel().getColumn(i).setPreferredWidth(w[i]);
    }

    /** A table with its header, growing with its rows (for tables inside a page that scrolls). */
    static JPanel flush(JTable t) {
        JPanel p = new JPanel(new BorderLayout());
        p.setOpaque(false);
        p.add(t.getTableHeader(), BorderLayout.NORTH);
        p.add(t, BorderLayout.CENTER);
        t.setFillsViewportHeight(false);
        return p;
    }

    /** A table inside a scroll area of a fixed height. */
    static JScrollPane scrollTable(JTable t, int height) {
        JScrollPane sp = scroll(t);
        sp.setPreferredSize(new Dimension(100, height));
        return sp;
    }

    /** A scroll area with thin dark scroll bars. */
    static JScrollPane scroll(Component c) {
        JScrollPane sp = new JScrollPane(c);
        sp.setBorder(BorderFactory.createEmptyBorder());
        sp.setViewportBorder(null);
        sp.setOpaque(false);
        sp.getViewport().setBackground(SURFACE);
        sp.getVerticalScrollBar().setUI(new ThinScrollBar());
        sp.getHorizontalScrollBar().setUI(new ThinScrollBar());
        sp.getVerticalScrollBar().setPreferredSize(new Dimension(10, 10));
        sp.getHorizontalScrollBar().setPreferredSize(new Dimension(10, 10));
        sp.getVerticalScrollBar().setUnitIncrement(20);
        sp.getHorizontalScrollBar().setUnitIncrement(20);
        JPanel corner = new JPanel();
        corner.setBackground(SURFACE);
        sp.setCorner(JScrollPane.UPPER_RIGHT_CORNER, corner);
        return sp;
    }

    /** Scroll bar with a rounded grey thumb and no arrow buttons (web: thin scrollbars). */
    static class ThinScrollBar extends BasicScrollBarUI {
        @Override
        protected void configureScrollBarColors() {
            thumbColor = BORDER_STRONG;
            trackColor = SURFACE;
        }

        @Override
        protected JButton createDecreaseButton(int orientation) {
            return noButton();
        }

        @Override
        protected JButton createIncreaseButton(int orientation) {
            return noButton();
        }

        private static JButton noButton() {
            JButton b = new JButton();
            b.setPreferredSize(new Dimension(0, 0));
            return b;
        }

        @Override
        protected void paintTrack(Graphics g, JComponent c, Rectangle r) {
            g.setColor(c.getParent() == null ? SURFACE : c.getParent().getBackground());
            g.fillRect(r.x, r.y, r.width, r.height);
        }

        @Override
        protected void paintThumb(Graphics g, JComponent c, Rectangle r) {
            if (r.isEmpty()) return;
            Graphics2D g2 = smooth(g);
            g2.setColor(isThumbRollover() ? TEXT3 : BORDER_STRONG);
            g2.fillRoundRect(r.x + 2, r.y + 2, r.width - 4, r.height - 4, 8, 8);
            g2.dispose();
        }
    }

    /** A coloured dot followed by the text, e.g. "● executing" (web: .st). */
    static void dot(JLabel cell, Color c) {
        cell.setText("●  " + cell.getText());
        cell.setForeground(c);
        cell.setFont(BOLD.deriveFont(12f));
    }
}
