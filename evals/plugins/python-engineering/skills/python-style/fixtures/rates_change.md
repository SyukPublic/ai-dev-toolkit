### billing/rates.py (new methods of RateTable in this change)

```python
    @classmethod
    def merged(cls, *tables: RateTable) -> RateTable:
        """Combine several tables; a later table wins on a duplicate code.

        :param tables: the tables to combine.
        :returns: a new table.
        """
        combined = cls()
        for table in tables:
            combined._rates.update(table._rates)
        return combined

    def total(self, usage: dict[str, float]) -> result.Result[decimal.Decimal]:
        """Price the usage of one billing period.

        :param usage: units used per tariff code.
        :returns: the amount, or the first lookup error.
        """
        amount = decimal.Decimal(0)
        for code, units in usage.items():
            found = self.get(code)
            if isinstance(found, result.Err):
                return found
            amount += found.value.per_unit * units
        return result.Ok(amount)

    def apply_discount(
        self, codes: list[str], percent: decimal.Decimal, seen: set[str] = set()
    ) -> result.Result[int]:
        """Lower the given rates by a percentage, each code once.

        :param codes: tariff codes to discount.
        :param percent: discount in percent, such as ``decimal.Decimal("10")``.
        :param seen: codes already discounted in this run.
        :returns: the number of rates changed, or the first lookup error.
        """
        changed = 0
        for code in codes:
            if code in seen:
                continue
            found = self.get(code)
            if isinstance(found, result.Err):
                return found
            factor = 1 - percent / 100
            self._rates[code] = Rate(code, found.value.per_unit * factor)
            seen.add(code)
            changed += 1
        return result.Ok(changed)

    def export_batches(self, size: int) -> list[list[Rate]]:
        """Split the rates into batches for the upstream API.

        :param size: rates per batch.
        :returns: the batches, in code order.
        """
        rates = sorted(self._rates.values(), key=lambda rate: rate.code)
        return [rates[i : i + size] for i in range(0, len(rates) - size, size)]
```
