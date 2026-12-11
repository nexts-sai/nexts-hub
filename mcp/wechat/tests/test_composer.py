from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

from PIL import Image, ImageDraw, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wechat_composer as composer
import wechat_ui


def window_image(editor_height, toolbar=True):
    image = Image.new("RGB", (680, 430), "#fafafa")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 248, 430), fill="#eaeaea")
    draw.rounded_rectangle((44, 20, 218, 47), radius=6, outline="#bbbbbb")
    top = 422 - editor_height
    draw.rounded_rectangle((259, top, 670, 422), radius=7, outline="#dddddd")
    draw.line((272, top + 7, 272, top + 19), fill="#07aa60", width=2)
    if toolbar:
        for x in (278, 305, 332, 360):
            draw.ellipse((x, 396, x + 11, 408), outline="#666666")
        draw.rounded_rectangle((605, 389, 656, 414), radius=3, fill="#eeeeee")
    return image, top


class EditorGeometryTests(unittest.TestCase):
    def test_compact_and_expanded_editors_keep_clicks_above_the_tools_across_scales(self):
        for height in (60, 130, 210):
            source, top = window_image(height)
            for scale in (0.8, 1, 1.25, 1.5, 2, 2.5):
                size = tuple(round(v * scale) for v in source.size)
                image = source.resize(size, Image.Resampling.BILINEAR)
                for frame in (image, ImageOps.invert(image)):
                    with self.subTest(height=height, scale=scale):
                        box = composer.editor_bounds(frame)
                        self.assertIsNotNone(box)
                        x = (box[0] + box[2]) / (2 * scale)
                        y = (box[1] + box[3]) / (2 * scale)
                        self.assertTrue(259 < x < 670 and top < y < 389)

    def test_an_outline_without_the_composer_toolbar_is_not_an_input_target(self):
        image, _ = window_image(70, toolbar=False)
        self.assertIsNone(composer.editor_bounds(image))

    def test_only_a_thin_caret_in_the_edit_area_indicates_focus(self):
        image, _ = window_image(110)
        box = composer.editor_bounds(image)
        edit = image.crop(box)
        self.assertTrue(composer.has_colored_caret(edit))
        blank = Image.new("RGB", edit.size, "#fafafa")
        self.assertTrue(composer.caret_blinked(blank, edit))
        self.assertFalse(composer.caret_blinked(edit, edit))
        ImageDraw.Draw(blank).rectangle((20, 3, 45, 20), fill="green")
        self.assertFalse(composer.has_colored_caret(blank))
        self.assertFalse(composer.caret_blinked(blank, edit))


class EditorFocusTests(unittest.TestCase):
    def setUp(self):
        self.editor = Mock()
        self.editor.area = (-810, 115, -100, 150)
        self.editor.point.return_value = (-455, 132)
        self.first = Image.new("RGB", (710, 35), "white")
        located = patch.object(composer, "locate_editor", return_value=(self.editor, self.first))
        self.locate = located.start()
        self.addCleanup(located.stop)
        read = patch.object(wechat_ui, "read_window")
        self.read = read.start()
        self.addCleanup(read.stop)
        self.click = Mock()

    def test_autofocused_chat_uses_the_existing_caret_without_a_click(self):
        self.assertIs(composer.focus_editor(123, "contact", self.click), self.editor)
        self.click.assert_not_called()
        self.read.assert_not_called()

    def test_uncertain_focus_clicks_only_the_revalidated_edit_area(self):
        self.editor.focused.side_effect = [False, True]
        with patch.object(wechat_ui, "chat_heading_matches", return_value=True):
            self.assertIs(composer.focus_editor(123, "contact", self.click), self.editor)
        self.click.assert_called_once_with(-455, 132)
        self.assertEqual(self.locate.call_count, 2)

    def test_unconfirmed_recipient_and_moved_editor_do_not_get_clicked(self):
        self.editor.focused.return_value = False
        with patch.object(wechat_ui, "chat_heading_matches", return_value=False):
            with self.assertRaisesRegex(composer.ComposerUnavailable, "chat_heading_not_confirmed"):
                composer.focus_editor(123, "contact", self.click)
        self.locate.side_effect = [(self.editor, self.first), (Mock(), self.first)]
        with patch.object(wechat_ui, "chat_heading_matches", return_value=True):
            with self.assertRaisesRegex(composer.ComposerUnavailable, "composer_layout_changed"):
                composer.focus_editor(123, "contact", self.click)
        self.click.assert_not_called()

    def test_click_without_a_caret_does_not_authorize_paste(self):
        self.editor.focused.return_value = False
        with patch.object(wechat_ui, "chat_heading_matches", return_value=True):
            with self.assertRaisesRegex(composer.ComposerUnavailable, "composer_focus_unconfirmed"):
                composer.focus_editor(123, "contact", self.click)
        self.click.assert_called_once()

    def test_fallback_heading_ignores_a_match_in_the_sidebar_or_chat_body(self):
        def line(x, y, text):
            return dict(left=x, top=y, bottom=y+20, text=text)
        snapshot = dict(bounds=(-1200, 0, -400, 600), scale=2, height=1200,
                        lines=[line(40, 35, "Example"), line(800, 310, "Example")])
        self.assertFalse(wechat_ui.chat_heading_matches(snapshot, "Example", -800))
        snapshot["lines"].append(line(806, 40, "Example (12)"))
        self.assertTrue(wechat_ui.chat_heading_matches(snapshot, "Example", -800))
        snapshot["lines"].append(line(806, 25, "Another chat"))
        self.assertFalse(wechat_ui.chat_heading_matches(snapshot, "Example", -800))
