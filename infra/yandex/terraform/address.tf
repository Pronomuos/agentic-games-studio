resource "yandex_vpc_address" "games" {
  count               = var.reserve_static_ip ? 1 : 0
  name                = "ip-flumen-games-dev"
  deletion_protection = false

  external_ipv4_address {
    zone_id = var.zone
  }
}
