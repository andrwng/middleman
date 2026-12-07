# Floating comment while writing

Discussed in conversation on 2026-12-06.

## Intent

In docs mode, each comment card sits in the right gutter, level with the
top of the block it comments on: a paragraph, list, table or code block.
The card scrolls with the doc. On a long block, the card you're writing in
goes off the top of the view as you read further down, so you can't look
at the doc while you write. The card you're writing in should stay on
screen wherever you scroll.

## Goals

- A card starts floating when you start writing in it. That means
  clicking or tabbing into its text box, or opening a new comment, whose
  box opens with the cursor in it.
- A floating card stays inside the doc panel:
  - When its spot is above the view, it sits just inside the top edge.
  - When its spot is below the view, it sits just inside the bottom edge.
  - Otherwise it sits at its spot.
- It keeps floating when you click into the doc, select text, open
  Contents or jump with it.
- It stops floating, and goes back to its spot, in two cases: you save,
  cancel or send, or you click into another card's text box. Only one card
  floats at a time.
- Every card with a text box floats this way:
  - a new comment;
  - Ask Claude;
  - a draft you're editing;
  - a review thread's reply box, or a comment of yours in it that you're
    editing;
  - an Ask Claude follow-up;
  - a reply to a GitHub comment.
- The other cards keep their places. The floating card is drawn over any
  card under it.

## Non-goals

- Narrow windows, where comments sit inline under their block rather than
  in a gutter.
- The diff view, which shows comments inline.

## Constraints

- Gutter cards are placed absolutely at their block's top, in one layer
  (`.comment-gutter`) with no height of its own. A stacking pass pushes
  overlapping cards down.
- The doc scrolls in its own panel (`.doc-body`).
- The cards with text boxes are shared with the diff view, so
  CommentGutter decides which card floats by watching focus and the text
  boxes. The cards themselves don't change.

## Approaches

1. **CSS sticky (chosen).** The floating card switches from absolute
   placement to sticky positioning, held 8px inside the panel's top and
   bottom edges. A top margin puts it at its spot. The browser keeps it in
   view, with no code running on scroll. A sticky box can't leave its
   parent, so the card layer must span the doc's full height.
2. **A scroll handler** that moves the card on every scroll event. It does
   the same job with more code, and the card can lag the scroll by a frame.
3. **Moving the card into an overlay** above the doc. That rebuilds the
   text box and loses what you typed.

## My calls

- **When a card stops floating.**
  - It keeps floating while the cursor is anywhere in the card or its text
    box holds text.
  - A new comment or Ask Claude box floats for as long as it's open, even
    before you type.
  - It stops when its text box goes away: you saved or cancelled, or
    closed the edit.
  - It also stops when the box is empty and the cursor is outside the
    card. So after you send a reply, the card floats until you click
    somewhere else.
- A card floats together with the other cards on its block, since the
  gutter places them as one unit.
- If a floating card is taller than the panel, the text box you're writing
  in stays in view, and the rest of the card runs past the edges. The first
  version kept such a card's top in view instead. That pushed a reply box at
  the bottom of a long thread out of view, and each keystroke then scrolled
  the doc to follow the caret. If the box itself is taller than the panel,
  its top stays in view.
- A floating card gets a shadow, so it reads as lying over the other
  cards.
